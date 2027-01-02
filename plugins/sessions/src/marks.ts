import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import {
  Archive,
  Input,
  isForeign,
  LoopApi,
  LoopEntry,
  ModelResult,
  noTurn,
  RunEnd,
  type Turn,
  turnAfter,
} from "@usepico/loop/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { Mark } from "./periods.ts";

const pageSize = 200;

const decodeEnd = Schema.decodeUnknownEffect(RunEnd);
const decodeResult = Schema.decodeUnknownEffect(ModelResult);
const decodeArchive = Schema.decodeUnknownEffect(Archive);
const decodeInput = Schema.decodeUnknownEffect(Input);
const decodeLoop = Schema.decodeUnknownEffect(LoopEntry);

const markOf = (
  { seq, kind, data }: Entry,
  after: Seq,
): Effect.Effect<ReadonlyArray<Mark>, Schema.SchemaError> =>
  Effect.gen(function* () {
    switch (kind) {
      case "run-start":
        return [{ seq, kind }] as const;
      case "run-end":
        return [{ seq, kind, end: yield* decodeEnd(data) }] as const;
      default: {
        const result = yield* decodeResult(data);
        if (result._tag !== "Reply" || result.seen < after) return [];
        const text = result.content
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("\n");
        return text === "" ? [] : [{ seq, kind: "reply", text } as const];
      }
    }
  });

const entriesIn = (
  session: SessionId,
  kinds: Arr.NonEmptyReadonlyArray<string>,
  order: "asc" | "desc",
  bounds: { readonly after?: Seq; readonly before?: Seq },
) =>
  Stream.paginate(bounds, (page) =>
    Effect.map(
      Actions.call(TranscriptApi.actions.read, {
        session,
        ...page,
        where: { _tag: "In", field: "kind", values: kinds },
        order,
        limit: pageSize,
      }),
      ({ entries }) =>
        [
          entries,
          entries.length < pageSize
            ? Option.none<typeof bounds>()
            : Option.map(Arr.last(entries), ({ seq }) =>
                order === "asc" ? { ...bounds, after: seq } : { ...bounds, before: seq },
              ),
        ] as const,
    ),
  );

const entriesAfter = (session: SessionId, kinds: Arr.NonEmptyReadonlyArray<string>, after: Seq) =>
  entriesIn(session, kinds, "asc", { after });

const hasAny = <A, E, R>(entries: Stream.Stream<A, E, R>) =>
  Effect.map(Stream.runHead(entries), Option.isSome);

export const marksAfter = (child: SessionId, after: Seq) =>
  entriesAfter(child, ["run-start", "run-end", "model-result"], after).pipe(
    Stream.mapEffect((entry) => Effect.orDie(markOf(entry, after))),
    Stream.flattenIterable,
    Stream.runCollect,
  );

export const newestEntry = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1 }),
    ({ last }) => last ?? Seq.make(0),
  );

export const newestBefore = (session: SessionId, before: Seq) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, before, order: "desc", limit: 1 }),
    ({ entries: [entry] }) => entry?.seq ?? Seq.make(0),
  );

export const newestArchive = (session: SessionId) =>
  Effect.gen(function* () {
    const {
      entries: [mark],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["archive"] },
      order: "desc",
      limit: 1,
    });
    if (mark === undefined) return undefined;
    const { archived, since, deleting } = yield* Effect.orDie(decodeArchive(mark.data));
    return { seq: mark.seq, archived, cutoff: since ?? mark.seq, deleting };
  });

export const parentLives = (parent: SessionId) =>
  Effect.gen(function* () {
    const deleting = (yield* newestArchive(parent))?.deleting === true;
    const found = yield* Actions.call(LoopApi.actions.model, { session: parent });
    return !deleting && "model" in found;
  });

export const archivedAt = (session: SessionId) =>
  Effect.gen(function* () {
    const {
      entries: [mark],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["run-start", "run-end", "archive"] },
      order: "desc",
      limit: 1,
    });
    if (mark?.kind !== "archive") return undefined;
    const { archived, since } = yield* Effect.orDie(decodeArchive(mark.data));
    return archived ? (since ?? mark.seq) : undefined;
  });

export const newestRunMark = (session: SessionId) =>
  Effect.gen(function* () {
    const {
      entries: [entry],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["run-start", "run-end"] },
      order: "desc",
      limit: 1,
    });
    if (entry === undefined) return undefined;
    const { seq, kind, data } = entry;
    return { seq, end: kind === "run-end" ? yield* Effect.orDie(decodeEnd(data)) : undefined };
  });

const textOf = (result: ModelResult) =>
  result._tag !== "Reply"
    ? ""
    : result.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

const replyOfRun = (session: SessionId, runEnd: Seq) =>
  Effect.gen(function* () {
    const start = yield* Stream.runHead(
      entriesIn(session, ["run-start"], "desc", { before: runEnd }),
    );
    if (Option.isNone(start)) return undefined;
    const texts = entriesIn(session, ["model-result"], "desc", {
      before: runEnd,
      after: start.value.seq,
    }).pipe(
      Stream.mapEffect(({ data }) => Effect.orDie(decodeResult(data))),
      Stream.map(textOf),
      Stream.filter((text) => text !== ""),
    );
    return Option.getOrUndefined(yield* Stream.runHead(texts));
  });

// The run that asked the user and is still unanswered, by the rule of turnAfter in pico/loop. The
// three kinds come from one descending read, up to the newest input that is not a notice, so an
// answer and its run cannot fall between two reads. Interrupted, failed and open runs are passed
// over. reply is the last text that run wrote.
export const questionOf = (session: SessionId) =>
  Effect.gen(function* () {
    const since = yield* entriesIn(session, ["input", "wait-for-user", "run-end"], "desc", {}).pipe(
      Stream.mapEffect((entry) => Effect.orDie(decodeLoop(entry))),
      Stream.takeWhile(
        (entry) => isForeign(entry) || entry.kind !== "input" || entry.data.notice === true,
      ),
      Stream.runCollect,
    );
    const turn = since.reduceRight<Turn>(
      (turn, entry) => (isForeign(entry) ? turn : turnAfter(turn, entry)),
      noTurn,
    );
    if (turn.waiting === null) return undefined;
    return { reply: yield* replyOfRun(session, turn.waiting) };
  });

export const holdsReport = (session: SessionId, after: Seq) =>
  entriesAfter(session, ["input"], after).pipe(
    Stream.mapEffect(({ data }) => Effect.orDie(decodeInput(data))),
    Stream.filter(({ from }) => from === JobsApi.name),
    hasAny,
  );

export const wroteInput = (session: SessionId, key: string, after: Seq) =>
  entriesAfter(session, ["input"], after).pipe(
    Stream.filter((entry) => entry.key === key),
    hasAny,
  );

export const archivedByParentAfter = (child: SessionId, after: Seq, parentEnded: Seq) =>
  entriesAfter(child, ["archive"], after).pipe(
    Stream.mapEffect(({ data }) => Effect.orDie(decodeArchive(data))),
    Stream.filter(({ since }) => since !== undefined && since > parentEnded),
    hasAny,
  );
