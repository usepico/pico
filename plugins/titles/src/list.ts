import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { type Entry, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { titleKind } from "./entry.ts";
import { titleIn } from "./title.ts";

const everySecond = Schedule.spaced("1 second");

// A title is undefined until an input that is not a notice is written.
type Sessions = ReadonlyMap<SessionId, string | null | undefined>;

type Event =
  | {
      readonly _tag: "Sessions";
      readonly list: ReadonlyArray<{ id: SessionId }>;
    }
  | { readonly _tag: "Entry"; readonly entry: Entry };

const titled = (first: Entry | undefined) =>
  Effect.gen(function* () {
    if (first === undefined) return undefined;
    let entry = first;
    for (;;) {
      const title = titleIn([entry]);
      if (title !== undefined) return title;
      const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
        session: entry.session,
        after: entry.seq,
        where: { _tag: "In", field: "kind", values: ["input"] },
        limit: 1,
      });
      const [next] = entries;
      if (next === undefined) return undefined;
      entry = next;
    }
  });

// The titles of these sessions as they are now: the stored one, else the one their first input gives.
const titlesOf = (ids: ReadonlyArray<SessionId>) =>
  Effect.gen(function* () {
    const titles = new Map<SessionId, string | null | undefined>();
    if (ids.length === 0) return titles;
    for (const entry of yield* Actions.call(TranscriptApi.actions.first, {
      sessions: ids,
      kind: titleKind,
    })) {
      const title = titleIn([entry]);
      if (typeof title === "string") titles.set(entry.session, title);
    }
    const unstored = ids.filter((id) => !titles.has(id));
    if (unstored.length === 0) return titles;
    const firsts = new Map(
      (yield* Actions.call(TranscriptApi.actions.first, {
        sessions: unstored,
        kind: "input",
      })).map((entry) => [entry.session, entry]),
    );
    for (const id of unstored) titles.set(id, yield* titled(firsts.get(id)));
    return titles;
  });

// A session in the list that is not held is new, so its title is read; every other keeps what it holds.
const sessionsAfter = (held: Sessions, list: ReadonlyArray<{ id: SessionId }>) =>
  Effect.gen(function* () {
    const read = yield* titlesOf(list.filter(({ id }) => !held.has(id)).map(({ id }) => id));
    return new Map(list.map(({ id }) => [id, held.has(id) ? held.get(id) : read.get(id)]));
  });

// A title entry, or the input of a session that has no title, only says that the title of its session may
// have changed. It is read as it is now.
const entryOf = (held: Sessions, { kind, session }: Entry) =>
  Effect.gen(function* () {
    if (!held.has(session) || (kind === "input" && held.get(session) !== undefined)) return held;
    const now = (yield* titlesOf([session])).get(session);
    return now === held.get(session) ? held : new Map(held).set(session, now);
  });

const listOf = (held: Sessions) =>
  [...held].map(([session, title]) => ({ session, title: title ?? null }));

// Reads the sessions the transcript lists and each input and title it writes. Entries come only through the tail,
// which is subscribed before anything is read so that no input falls between. A read that fails, or
// a transcript stream that fails or ends, ends the round, and the next one starts a second later and
// reads everything anew; the lists stay as they were until it has read them.
const round = Stream.unwrap(
  Effect.gen(function* () {
    const tail = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
    const sessions = yield* Actions.subscribe(TranscriptApi.actions.sessions, {});
    return Stream.merge(
      Stream.map(sessions, (list): Event => ({ _tag: "Sessions", list })),
      Stream.map(
        Stream.filter(tail, ({ kind }) => kind === "input" || kind === titleKind),
        (entry): Event => ({ _tag: "Entry", entry }),
      ),
      { haltStrategy: "either" },
    ).pipe(
      Stream.mapAccumEffect(
        (): Sessions | undefined => undefined,
        (held, event) => {
          if (event._tag === "Sessions") {
            return Effect.map(
              sessionsAfter(held ?? new Map(), event.list),
              (next) => [next, [listOf(next)]] as const,
            );
          }
          if (held === undefined) return Effect.succeed([held, []] as const);
          return Effect.map(
            entryOf(held, event.entry),
            (next) => [next, next === held ? [] : [listOf(next)]] as const,
          );
        },
      ),
    );
  }),
).pipe(Stream.tapError((error) => Effect.logError("pico/titles lost the transcript", error)));

export const sharedLists = Stream.share(
  Stream.changes(Stream.retry(Stream.repeat(round, everySecond), everySecond)),
  { capacity: 1, strategy: "sliding", replay: 1 },
);
