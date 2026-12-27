import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { type Entry, type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { titleIn } from "./title.ts";

const everySecond = Schedule.spaced("1 second");

// first is the seq of the session's oldest input, a notice or not. title is undefined until an input
// that is not a notice is written.
interface Held {
  readonly first: Seq | undefined;
  readonly title: string | null | undefined;
}

type Sessions = ReadonlyMap<SessionId, Held>;

type Event =
  | { readonly _tag: "Sessions"; readonly ids: ReadonlyArray<SessionId> }
  | { readonly _tag: "Input"; readonly entry: Entry };

const titled = (first: Entry | undefined) =>
  Effect.gen(function* () {
    if (first === undefined) return { first: undefined, title: undefined } satisfies Held;
    let entry = first;
    for (;;) {
      const title = titleIn([entry]);
      if (title !== undefined) return { first: first.seq, title } satisfies Held;
      const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
        session: entry.session,
        after: entry.seq,
        where: { _tag: "In", field: "kind", values: ["input"] },
        limit: 1,
      });
      const [next] = entries;
      if (next === undefined) return { first: first.seq, title: undefined } satisfies Held;
      entry = next;
    }
  });

// A session in the list that holds a different oldest input than the one read now was deleted and made
// again under its id, so it is read anew; every other keeps what it holds.
const sessionsAfter = (held: Sessions, ids: ReadonlyArray<SessionId>) =>
  Effect.gen(function* () {
    const firsts = new Map(
      (yield* Actions.call(TranscriptApi.actions.first, { sessions: ids, kind: "input" })).map(
        (entry) => [entry.session, entry],
      ),
    );
    const next = new Map<SessionId, Held>();
    for (const id of ids) {
      const first = firsts.get(id);
      const kept = held.get(id);
      next.set(id, kept !== undefined && kept.first === first?.seq ? kept : yield* titled(first));
    }
    return next;
  });

// An input of a session that has no title yet only says that its inputs may have changed. They are read
// as they are now, since the entry can belong to a session that was deleted and made again under its id.
const inputsOf = (held: Sessions, session: SessionId) =>
  Effect.gen(function* () {
    const kept = held.get(session);
    if (kept === undefined || kept.title !== undefined) return held;
    const [first] = yield* Actions.call(TranscriptApi.actions.first, {
      sessions: [session],
      kind: "input",
    });
    const now = yield* titled(first);
    return now.first === kept.first && now.title === kept.title
      ? held
      : new Map(held).set(session, now);
  });

const listOf = (held: Sessions) =>
  [...held].map(([session, { title }]) => ({ session, title: title ?? null }));

// Reads the sessions the transcript lists and each input it writes. Entries come only through the tail,
// which is subscribed before anything is read so that no input falls between. A read that fails, or
// a transcript stream that fails or ends, ends the round, and the next one starts a second later and
// reads everything anew; the lists stay as they were until it has read them.
const round = Stream.unwrap(
  Effect.gen(function* () {
    const tail = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
    const sessions = yield* Actions.subscribe(TranscriptApi.actions.sessions, {});
    return Stream.merge(
      Stream.map(sessions, (list): Event => ({ _tag: "Sessions", ids: list.map(({ id }) => id) })),
      Stream.map(
        Stream.filter(tail, ({ kind }) => kind === "input"),
        (entry): Event => ({ _tag: "Input", entry }),
      ),
      { haltStrategy: "either" },
    ).pipe(
      Stream.mapAccumEffect(
        (): Sessions | undefined => undefined,
        (held, event) => {
          if (event._tag === "Sessions") {
            return Effect.map(
              sessionsAfter(held ?? new Map(), event.ids),
              (next) => [next, [listOf(next)]] as const,
            );
          }
          if (held === undefined) return Effect.succeed([held, []] as const);
          return Effect.map(
            inputsOf(held, event.entry.session),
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
