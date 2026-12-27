import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { LoopApi } from "./api.ts";
import { OwnEntry } from "./entry.ts";
import { noTurn, type Turn, turnAfter } from "./turn.ts";

type SessionState = (typeof LoopApi.actions.states.output.Type)[number];

const everySecond = Schedule.spaced("1 second");

const kinds = ["run-start", "run-end", "wait-for-user", "input", "archive"] as const;
const isStateKind = (kind: string) => kinds.some((each) => each === kind);

const decodeOwn = Schema.decodeUnknownOption(OwnEntry);

// through is the newest entry of the session, of any kind, that the state includes.
interface Held {
  readonly state: SessionState;
  readonly turn: Turn;
  readonly through: Seq;
}

const after = (held: Held, entry: Entry): Held => {
  if (entry.seq <= held.through) return held;
  const own = Option.getOrUndefined(decodeOwn(entry));
  const turn = own === undefined ? held.turn : turnAfter(held.turn, own);
  const state = { ...held.state, needsUser: turn.waiting !== null };
  const next = { turn, through: entry.seq };
  switch (own?.kind) {
    case "run-start":
      return { ...next, state: { ...state, running: true } };
    case "run-end":
      return {
        ...next,
        state: { ...state, running: false, end: { seq: own.seq, tag: own.data._tag } },
      };
    case "archive":
      return { ...next, state: { ...state, archived: own.data.archived } };
    default:
      return { ...next, state };
  }
};

const pageSize = 8;

// The turn of a session that has a wait-for-user entry, from the entries at or below head after its
// newest input that is not a notice, which resets it. A session without a wait-for-user entry has none.
const turnOf = (session: SessionId, head: Seq) =>
  Effect.gen(function* () {
    const since: Array<OwnEntry> = [];
    let before = Seq.make(head + 1);
    for (;;) {
      const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
        session,
        before,
        order: "desc",
        limit: pageSize,
        where: { _tag: "In", field: "kind", values: ["input", "wait-for-user", "run-end"] },
      });
      for (const entry of entries) {
        const own = Option.getOrUndefined(decodeOwn(entry));
        if (own?.kind === "input" && own.data.notice !== true)
          return since.reduceRight(turnAfter, noTurn);
        if (own !== undefined) since.push(own);
      }
      const oldest = entries.at(-1);
      if (entries.length < pageSize || oldest === undefined)
        return since.reduceRight(turnAfter, noTurn);
      before = oldest.seq;
    }
  });

// The state of each session from its newest run-start, run-end, archive and wait-for-user, all read
// at one moment, which is head: the state includes every entry at or below it.
const readSessions = (ids: ReadonlyArray<SessionId>) =>
  Effect.gen(function* () {
    if (ids.length === 0) return [];
    const { entries, head } = yield* Actions.call(TranscriptApi.actions.newest, {
      sessions: ids,
      kinds: ["run-start", "run-end", "archive", "wait-for-user"],
    });
    const newest = new Map<SessionId, Map<string, OwnEntry>>();
    for (const entry of entries) {
      const own = Option.getOrUndefined(decodeOwn(entry));
      if (own === undefined) continue;
      const mine = newest.get(entry.session) ?? new Map<string, OwnEntry>();
      newest.set(entry.session, mine.set(own.kind, own));
    }
    return yield* Effect.forEach(
      ids,
      (session) =>
        Effect.gen(function* () {
          const mine = newest.get(session);
          const start = mine?.get("run-start");
          const end = mine?.get("run-end");
          const archive = mine?.get("archive");
          const turn = mine?.has("wait-for-user") === true ? yield* turnOf(session, head) : noTurn;
          return {
            turn,
            through: head,
            state: {
              session,
              archived: archive?.kind === "archive" && archive.data.archived,
              running: start !== undefined && (end === undefined || start.seq > end.seq),
              needsUser: turn.waiting !== null,
              end: end?.kind === "run-end" ? { seq: end.seq, tag: end.data._tag } : null,
            },
          } satisfies Held;
        }),
      { concurrency: 8 },
    );
  });

type Event =
  | { readonly _tag: "Sessions"; readonly ids: ReadonlyArray<SessionId> }
  | { readonly _tag: "Entry"; readonly entry: Entry };

type Sessions = ReadonlyMap<SessionId, Held>;

const listOf = (held: Sessions) => [...held.values()].map(({ state }) => state);

const same = (a: SessionState, b: SessionState) =>
  a.archived === b.archived &&
  a.running === b.running &&
  a.needsUser === b.needsUser &&
  a.end?.seq === b.end?.seq;

// Reads the sessions the transcript lists, each once, and follows the tail, which is subscribed before
// anything is read so that no entry falls between. A session's state skips an entry at or below the
// newest one it includes, so an entry that the read and the tail both bring counts once. A read that
// fails, or a stream of the transcript that fails or ends, ends the round, and the next one starts a
// second later and reads everything anew; the list stays as it was until it has read it.
const round = Stream.unwrap(
  Effect.gen(function* () {
    const tail = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
    const sessions = yield* Actions.subscribe(TranscriptApi.actions.sessions, {});
    const held = new Map<SessionId, Held>();
    return Stream.merge(
      Stream.map(sessions, (list): Event => ({ _tag: "Sessions", ids: list.map(({ id }) => id) })),
      Stream.map(
        Stream.filter(tail, ({ kind }) => isStateKind(kind)),
        (entry): Event => ({ _tag: "Entry", entry }),
      ),
      { haltStrategy: "either" },
    ).pipe(
      Stream.mapEffect((event) =>
        Effect.gen(function* () {
          if (event._tag === "Entry") {
            const kept = held.get(event.entry.session);
            if (kept === undefined) return [];
            const next = after(kept, event.entry);
            held.set(event.entry.session, next);
            return same(kept.state, next.state) ? [] : [listOf(held)];
          }
          const ids = new Set(event.ids);
          for (const id of held.keys()) if (!ids.has(id)) held.delete(id);
          const read = yield* readSessions(event.ids.filter((id) => !held.has(id)));
          for (const each of read) held.set(each.state.session, each);
          return [listOf(held)];
        }),
      ),
      Stream.flattenIterable,
    );
  }),
).pipe(Stream.tapError((error) => Effect.logError("pico/loop lost the transcript", error)));

export const sharedStates = Stream.share(
  Stream.changes(Stream.retry(Stream.repeat(round, everySecond), everySecond)),
  { capacity: 1, strategy: "sliding", replay: 1, idleTimeToLive: Duration.infinity },
);
