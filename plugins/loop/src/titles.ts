import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { type Entry, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Input } from "./entry.ts";
import { kinds } from "./run/run-marks.ts";
import { titleOf } from "./title.ts";

const decodeInput = Schema.decodeUnknownEffect(Input);

// The title that an input gives its session, or undefined when it is a notice.
const titleBy = (entry: Entry) =>
  decodeInput(entry.data).pipe(
    Effect.map((input) => (input.notice === true ? undefined : titleOf(input))),
    Effect.catch((error) =>
      Effect.as(Effect.logError("the loop could not read the session's title", error), null),
    ),
    Effect.annotateLogs({ session: entry.session }),
  );

const titleFrom = (first: Entry) =>
  Effect.gen(function* () {
    let entry: Entry | undefined = first;
    while (entry !== undefined) {
      const title = yield* titleBy(entry);
      if (title !== undefined) return title;
      const { entries }: { readonly entries: ReadonlyArray<Entry> } = yield* Actions.call(
        TranscriptApi.actions.read,
        {
          session: entry.session,
          after: entry.seq,
          where: kinds(["input"]),
          limit: 1,
        },
      );
      entry = entries[0];
    }
    return null;
  });

const everySecond = Schedule.spaced("1 second");

type Titles = ReadonlyMap<SessionId, string | null>;

// The titles of the sessions there are, those of held kept as they are except the one of fresh.
const titlesAfter = (held: Titles, fresh: SessionId | undefined) =>
  Effect.gen(function* () {
    const listed = yield* Actions.call(TranscriptApi.actions.list, {});
    const next = new Map(
      listed.map(({ id }) => [id, id === fresh ? null : (held.get(id) ?? null)]),
    );
    const firsts = yield* Actions.call(TranscriptApi.actions.first, {
      sessions: listed.map(({ id }) => id).filter((id) => id === fresh || !held.has(id)),
      kind: "input",
    });
    for (const first of firsts) next.set(first.session, yield* titleFrom(first));
    return next;
  });

const without = (held: Titles, fresh: SessionId | undefined): Titles =>
  new Map([...held].filter(([session]) => session !== fresh));

// changed names each session that got an input or was deleted. A deleted one may be there again by the
// time its name is read, as a new session with the same id. A read that fails leaves the list as it was, and
// the next change reads what it missed; the first list has none to leave, so it is read until it is there.
const titleLists = (changed: PubSub.PubSub<SessionId>) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const changes = yield* PubSub.subscribe(changed);
      const sessions = Stream.unwrap(Actions.subscribe(TranscriptApi.actions.sessions, {})).pipe(
        Stream.tapError((error) => Effect.logError("the loop lost the list of sessions", error)),
        Stream.retry(everySecond),
      );
      return Stream.merge(
        Stream.map(sessions, () => undefined),
        Stream.fromSubscription(changes),
      ).pipe(
        Stream.mapAccumEffect(
          (): Titles | undefined => undefined,
          (held, fresh) => {
            const read = titlesAfter(held ?? new Map(), fresh).pipe(
              Effect.tapError((error) =>
                Effect.logError("the loop could not read the sessions' titles", error),
              ),
              Effect.map(
                (next) =>
                  [next, [[...next].map(([session, title]) => ({ session, title }))]] as const,
              ),
            );
            return held === undefined
              ? Effect.retry(read, everySecond)
              : Effect.orElseSucceed(read, () => [without(held, fresh), []] as const);
          },
        ),
        Stream.changes,
      );
    }),
  );

export const sharedTitles = (changed: PubSub.PubSub<SessionId>) =>
  Stream.share(titleLists(changed), { capacity: 1, strategy: "sliding", replay: 1 });
