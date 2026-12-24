import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newEntry, OwnEntry, type RunEnd, SessionModel } from "../entry.ts";
import type { HeldReplies } from "./held-replies.ts";

const kinds = (values: readonly [string, ...Array<string>]) =>
  ({ _tag: "In", field: "kind", values }) as const;

const decodeOwn = Schema.decodeUnknownEffect(OwnEntry);

export type SessionState =
  | { readonly _tag: "Open"; readonly start: Seq }
  | { readonly _tag: "Held" }
  | { readonly _tag: "Archived" }
  | { readonly _tag: "Deleting" }
  | { readonly _tag: "Idle" };

const stateOfMark = (mark: OwnEntry | undefined): SessionState => {
  switch (mark?.kind) {
    case "run-start":
      return { _tag: "Open", start: mark.seq };
    case "run-end":
      return mark.data._tag === "Interrupted" ? { _tag: "Held" } : { _tag: "Idle" };
    case "archive":
      if (mark.data.deleting === true) return { _tag: "Deleting" };
      return mark.data.archived ? { _tag: "Archived" } : { _tag: "Idle" };
    default:
      return { _tag: "Idle" };
  }
};

export const stateOf = (session: SessionId) =>
  Effect.gen(function* () {
    const {
      entries: [mark],
      last,
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      where: kinds(["run-start", "run-end", "archive"]),
      order: "desc",
      limit: 1,
    });
    const decoded = mark === undefined ? undefined : yield* Effect.orDie(decodeOwn(mark));
    return { state: stateOfMark(decoded), last };
  });

export const openRunOf = (session: SessionId) =>
  Effect.map(
    stateOf(session),
    ({ state, last }): { readonly start: Seq | undefined; readonly last: Seq | null } => ({
      start: state._tag === "Open" ? state.start : undefined,
      last,
    }),
  );

const decodeSeen = Schema.decodeUnknownEffect(Schema.Struct({ seen: Seq }));

export const firstInputAfter = (session: SessionId, after: Seq | undefined) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, {
      session,
      ...(after === undefined ? {} : { after }),
      where: kinds(["input"]),
      limit: 1,
    }),
    ({ entries: [input] }) => input?.seq,
  );

export const seenBy = (session: SessionId, since?: Seq) =>
  Effect.gen(function* () {
    const {
      entries: [result],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      ...(since === undefined ? {} : { after: since }),
      where: kinds(["model-result"]),
      order: "desc",
      limit: 1,
    });
    return result === undefined ? since : (yield* decodeSeen(result.data)).seen;
  });

export const hasWaitingInputAfter = (session: SessionId, start: Seq) =>
  Effect.gen(function* () {
    const input = yield* firstInputAfter(session, yield* seenBy(session, start));
    return input !== undefined;
  });

export const endOpenRun = <E = never, R = never>(
  session: SessionId,
  end: RunEnd,
  options: {
    readonly only?: Seq;
    readonly waiting?: (start: Seq) => Effect.Effect<boolean, E, R>;
    readonly held?: HeldReplies;
  } = {},
) =>
  Effect.gen(function* () {
    while (true) {
      const open = yield* openRunOf(session);
      if (open.start === undefined || (options.only !== undefined && open.start !== options.only))
        return { _tag: "NoOpenRun", last: open.last } as const;
      const waiting = options.waiting === undefined ? false : yield* options.waiting(open.start);
      const held =
        options.held === undefined
          ? ([] as const)
          : yield* options.held.unwritten(session, open.start);
      const ending = [...held, newEntry.runEnd(end)] as const;
      const answer = yield* Actions.call(TranscriptApi.actions.write, {
        session,
        entries: waiting ? [...ending, newEntry.runStart] : ending,
        expect: { last: open.last },
      });
      if (answer._tag === "Conflict") continue;
      const [seq, next] = answer._tag === "Written" ? answer.seqs.slice(held.length) : [];
      return seq === undefined
        ? ({ _tag: "NoOpenRun", last: open.last } as const)
        : ({ _tag: "Ended", start: open.start, seq, next } as const);
    }
  });

const decodeModel = Schema.decodeUnknownEffect(SessionModel);

export const sessionModel = (session: SessionId) =>
  Effect.gen(function* () {
    const {
      entries: [entry],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      where: kinds(["model"]),
      order: "desc",
      limit: 1,
    });
    return entry === undefined ? undefined : yield* Effect.orDie(decodeModel(entry.data));
  });

export const newestArchiveSeq = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, {
      session,
      where: kinds(["archive"]),
      order: "desc",
      limit: 1,
    }),
    ({ entries: [mark] }) => mark?.seq,
  );
