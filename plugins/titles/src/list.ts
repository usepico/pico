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

const withInput = (held: Sessions, entry: Entry): Sessions => {
  const kept = held.get(entry.session);
  if (kept === undefined || kept.title !== undefined) return held;
  const title = titleIn([entry]);
  const first = kept.first ?? entry.seq;
  if (title === undefined && first === kept.first) return held;
  return new Map(held).set(entry.session, { first, title });
};

const listOf = (held: Sessions) =>
  [...held].map(([session, { title }]) => ({ session, title: title ?? null }));

// Reads the sessions the transcript lists and each input it writes, and gives the first lists when
// that is read. Entries come only through the tail, which is subscribed before anything is read so that
// no input falls between. A read that fails leaves the list as it was, and the next change of the
// sessions reads what it missed; the first list has none to leave, so it is read until it is there. A
// transcript stream that fails or ends starts everything again a second later.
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
    ).pipe(
      Stream.mapAccumEffect(
        (): Sessions | undefined => undefined,
        (held, event) => {
          if (event._tag === "Input") {
            if (held === undefined) return Effect.succeed([held, []] as const);
            const next = withInput(held, event.entry);
            return Effect.succeed([next, next === held ? [] : [listOf(next)]] as const);
          }
          const read = sessionsAfter(held ?? new Map(), event.ids).pipe(
            Effect.tapError((error) =>
              Effect.logError("pico/titles could not read the sessions' titles", error),
            ),
            Effect.map((next) => [next, [listOf(next)]] as const),
          );
          return held === undefined
            ? Effect.retry(read, everySecond)
            : Effect.orElseSucceed(read, () => [held, []] as const);
        },
      ),
    );
  }),
).pipe(
  Stream.tapError((error) => Effect.logError("pico/titles lost the transcript", error)),
);

export const sharedLists = Stream.share(
  Stream.changes(Stream.retry(Stream.repeat(round, everySecond), everySecond)),
  { capacity: 1, strategy: "sliding", replay: 1 },
);
