import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { type Entry, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Input } from "./entry.ts";
import { kinds } from "./run/run-marks.ts";
import { titleOf } from "./title.ts";

const decodeInput = Schema.decodeUnknownEffect(Input);

const titleFrom = (first: Entry) =>
  Effect.gen(function* () {
    let entry: Entry | undefined = first;
    while (entry !== undefined) {
      const input = yield* Effect.orDie(decodeInput(entry.data));
      if (input.notice !== true) return titleOf(input);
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
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.as(Effect.logError("the loop could not read the session's title", cause), null),
    ),
    Effect.annotateLogs({ session: first.session }),
  );

// changed names each session that got an input or was deleted. A deleted one may be there again by the
// time its name is read, as a new session with the same id.
const titleLists = (changed: PubSub.PubSub<SessionId>) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const changes = yield* PubSub.subscribe(changed);
      const sessions = yield* Actions.subscribe(TranscriptApi.actions.sessions, {});
      return Stream.merge(
        Stream.map(sessions, () => undefined),
        Stream.fromSubscription(changes),
      ).pipe(
        Stream.mapAccumEffect(
          () => new Map<SessionId, string | null>(),
          (held, fresh) =>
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
              return [next, [[...next].map(([session, title]) => ({ session, title }))]] as const;
            }),
        ),
        Stream.changes,
      );
    }),
  );

export const sharedTitles = (changed: PubSub.PubSub<SessionId>) =>
  Stream.share(titleLists(changed), { capacity: 1, strategy: "sliding", replay: 1 });
