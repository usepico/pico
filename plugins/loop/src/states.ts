import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { LoopApi } from "./api.ts";
import { OwnEntry } from "./entry.ts";
import type { ResumeGate } from "./run/resume-gate.ts";
import { noTurn, type Turn, turnAfter } from "./turn.ts";

type Row = (typeof LoopApi.actions.states.output.Type)[number];
type SessionState = Omit<Row, "paused">;

const everySecond = Schedule.spaced("1 second");

const kinds = ["run-start", "run-end", "wait-for-user", "input", "archive"] as const;
const isStateKind = (kind: string) => kinds.some((each) => each === kind);

const decodeOwn = Schema.decodeUnknownOption(OwnEntry);

// An entry that moves a session in a list: a message the user sent, or the end of a run that said
// something last. A notice, an interrupted run and every other entry do not.
const countsAsMessage = (own: OwnEntry) =>
  (own.kind === "input" && own.data.notice !== true) ||
  (own.kind === "run-end" && own.data._tag !== "Interrupted");

// since is the time of the run-end that turn.waiting names, and means nothing while that is null.
interface Waiting {
  readonly turn: Turn;
  readonly since: number;
}

const noWait: Waiting = { turn: noTurn, since: 0 };

const waitAfter = (held: Waiting, own: OwnEntry, at: number): Waiting => {
  const turn = turnAfter(held.turn, own);
  return {
    turn,
    since: turn.waiting === held.turn.waiting ? held.since : at,
  };
};

const waitingOf = ({ turn, since }: Waiting) =>
  turn.waiting === null
    ? ({ needsUser: false } as const)
    : ({ needsUser: true, wait: { since, about: turn.about } } as const);

// through is the newest entry of the session, of any kind, that the state includes.
interface Held {
  readonly state: SessionState;
  readonly waiting: Waiting;
  readonly through: Seq;
}

const after = (held: Held, entry: Entry): Held => {
  if (entry.seq <= held.through) return held;
  const own = Option.getOrUndefined(decodeOwn(entry));
  const waiting = own === undefined ? held.waiting : waitAfter(held.waiting, own, entry.at);
  const { wait: _, ...kept } = held.state;
  const state = {
    ...kept,
    ...waitingOf(waiting),
    lastMessage: own !== undefined && countsAsMessage(own) ? entry.at : held.state.lastMessage,
  };
  const next = { waiting, through: entry.seq };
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

// Reads the entries of the kinds at or below head, newest first, until step returns a value.
const walkBack = <A>(
  session: SessionId,
  head: Seq,
  kinds: readonly [string, ...Array<string>],
  step: (own: OwnEntry, at: number) => Option.Option<A>,
) =>
  Effect.gen(function* () {
    let before = Seq.make(head + 1);
    for (;;) {
      const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
        session,
        before,
        order: "desc",
        limit: pageSize,
        where: { _tag: "In", field: "kind", values: kinds },
      });
      for (const entry of entries) {
        const own = Option.getOrUndefined(decodeOwn(entry));
        const found = own === undefined ? Option.none() : step(own, entry.at);
        if (Option.isSome(found)) return found;
      }
      const oldest = entries.at(-1);
      if (entries.length < pageSize || oldest === undefined) return Option.none();
      before = oldest.seq;
    }
  });

interface Stamped {
  readonly own: OwnEntry;
  readonly at: number;
}

// The turn of a session that has a wait-for-user entry, from the entries at or below head after its
// newest input that is not a notice, which resets it. A session without a wait-for-user entry has none.
const waitingFrom = (session: SessionId, head: Seq) =>
  Effect.gen(function* () {
    const since: Array<Stamped> = [];
    yield* walkBack(session, head, ["input", "wait-for-user", "run-end"], (own, at) => {
      if (own.kind === "input" && own.data.notice !== true) return Option.some(own);
      since.push({ own, at });
      return Option.none();
    });
    return since.reduceRight((held, { own, at }) => waitAfter(held, own, at), noWait);
  });

// The time of the newest entry that counts as a message. When the newer of the newest input and the
// newest run-end counts, that is it; otherwise the entries before them are read.
const lastMessageOf = (session: SessionId, head: Seq, newest: ReadonlyArray<Stamped | undefined>) =>
  Effect.gen(function* () {
    const latest = newest
      .filter((each) => each !== undefined)
      .toSorted((a, b) => b.own.seq - a.own.seq)[0];
    if (latest === undefined) return null;
    if (countsAsMessage(latest.own)) return latest.at;
    const found = yield* walkBack(session, head, ["input", "run-end"], (own, at) =>
      countsAsMessage(own) ? Option.some(at) : Option.none(),
    );
    return Option.getOrNull(found);
  });

// The state of each session from its newest run-start, run-end, archive and wait-for-user, all read
// at one moment, which is head: the state includes every entry at or below it.
const readSessions = (ids: ReadonlyArray<SessionId>) =>
  Effect.gen(function* () {
    if (ids.length === 0) return [];
    const { entries, head } = yield* Actions.call(TranscriptApi.actions.newest, {
      sessions: ids,
      kinds: ["run-start", "run-end", "archive", "wait-for-user", "input"],
    });
    const newest = new Map<SessionId, Map<string, Stamped>>();
    for (const entry of entries) {
      const own = Option.getOrUndefined(decodeOwn(entry));
      if (own === undefined) continue;
      const mine = newest.get(entry.session) ?? new Map<string, Stamped>();
      newest.set(entry.session, mine.set(own.kind, { own, at: entry.at }));
    }
    return yield* Effect.forEach(
      ids,
      (session) =>
        Effect.gen(function* () {
          const mine = newest.get(session);
          const start = mine?.get("run-start")?.own;
          const end = mine?.get("run-end")?.own;
          const archive = mine?.get("archive")?.own;
          const waiting =
            mine?.has("wait-for-user") === true ? yield* waitingFrom(session, head) : noWait;
          const lastMessage = yield* lastMessageOf(session, head, [
            mine?.get("run-end"),
            mine?.get("input"),
          ]);
          return {
            waiting,
            through: head,
            state: {
              session,
              archived: archive?.kind === "archive" && archive.data.archived,
              running: start !== undefined && (end === undefined || start.seq > end.seq),
              ...waitingOf(waiting),
              end: end?.kind === "run-end" ? { seq: end.seq, tag: end.data._tag } : null,
              lastMessage,
            },
          } satisfies Held;
        }),
      { concurrency: 8 },
    );
  });

type Event =
  | { readonly _tag: "Sessions"; readonly ids: ReadonlyArray<SessionId> }
  | { readonly _tag: "Entry"; readonly entry: Entry }
  | { readonly _tag: "Gate" };

type Sessions = ReadonlyMap<SessionId, Held>;

const listOf = (held: Sessions, gate: ResumeGate): ReadonlyArray<Row> =>
  [...held.values()].map(({ state }) => ({
    ...state,
    paused: state.running && gate.holds(state.session),
  }));

// Reads the sessions the transcript lists, each once, and follows the tail, which is subscribed before
// anything is read so that no entry falls between. A session's state skips an entry at or below the
// newest one it includes, so an entry that the read and the tail both bring counts once. A read that
// fails, or a stream of the transcript that fails or ends, ends the round, and the next one starts a
// second later and reads everything anew; the list stays as it was until it has read it.
const round = (gate: ResumeGate, gateChanges: PubSub.PubSub<void>) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const tail = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
      const sessions = yield* Actions.subscribe(TranscriptApi.actions.sessions, {});
      const held = new Map<SessionId, Held>();
      let loaded = false;
      return Stream.merge(
        Stream.merge(
          Stream.map(sessions, (list): Event => ({
            _tag: "Sessions",
            ids: list.map(({ id }) => id),
          })),
          Stream.map(
            Stream.filter(tail, ({ kind }) => isStateKind(kind)),
            (entry): Event => ({ _tag: "Entry", entry }),
          ),
          { haltStrategy: "either" },
        ),
        Stream.map(Stream.fromPubSub(gateChanges), (): Event => ({ _tag: "Gate" })),
        { haltStrategy: "left" },
      ).pipe(
        Stream.mapEffect((event) =>
          Effect.gen(function* () {
            if (event._tag === "Gate") return loaded ? [listOf(held, gate)] : [];
            if (event._tag === "Entry") {
              const kept = held.get(event.entry.session);
              if (kept === undefined) return [];
              const next = after(kept, event.entry);
              held.set(event.entry.session, next);
              return [listOf(held, gate)];
            }
            const ids = new Set(event.ids);
            for (const id of held.keys()) if (!ids.has(id)) held.delete(id);
            const read = yield* readSessions(event.ids.filter((id) => !held.has(id)));
            for (const each of read) held.set(each.state.session, each);
            loaded = true;
            return [listOf(held, gate)];
          }),
        ),
        Stream.flattenIterable,
      );
    }),
  ).pipe(Stream.tapError((error) => Effect.logError("pico/loop lost the transcript", error)));

export const sharedStates = (gate: ResumeGate, gateChanges: PubSub.PubSub<void>) =>
  Stream.share(
    Stream.changes(Stream.retry(Stream.repeat(round(gate, gateChanges), everySecond), everySecond)),
    { capacity: 1, strategy: "sliding", replay: 1, idleTimeToLive: Duration.infinity },
  );
