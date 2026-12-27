import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { Archive, Input, ModelResult, RunEnd } from "@usepico/loop/api";
import { type Entry, type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { Mark } from "./periods.ts";

const pageSize = 200;

const decodeEnd = Schema.decodeUnknownEffect(RunEnd);
const decodeResult = Schema.decodeUnknownEffect(ModelResult);
const decodeArchive = Schema.decodeUnknownEffect(Archive);
const decodeInput = Schema.decodeUnknownEffect(Input);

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

const entriesAfter = (session: SessionId, kinds: Arr.NonEmptyReadonlyArray<string>, after: Seq) =>
  Stream.paginate(after, (from) =>
    Effect.map(
      Actions.call(TranscriptApi.actions.read, {
        session,
        after: from,
        where: { _tag: "In", field: "kind", values: kinds },
        limit: pageSize,
      }),
      ({ entries }) =>
        [
          entries,
          entries.length < pageSize
            ? Option.none<Seq>()
            : Option.map(Arr.last(entries), ({ seq }) => seq),
        ] as const,
    ),
  );

const hasAny = <A, E, R>(entries: Stream.Stream<A, E, R>) =>
  Effect.map(Stream.runHead(entries), Option.isSome);

export const marksAfter = (child: SessionId, after: Seq) =>
  entriesAfter(child, ["run-start", "run-end", "model-result"], after).pipe(
    Stream.mapEffect((entry) => Effect.orDie(markOf(entry, after))),
    Stream.flattenIterable,
    Stream.runCollect,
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

// The user's turn in a session: the newest wait-for-user entry, when the first run-end after it is
// WaitingForUser and no input after it is anything but a notice. Its seq is that run-end's.
export const questionOf = (session: SessionId) =>
  Effect.gen(function* () {
    const read = (
      values: Arr.NonEmptyReadonlyArray<string>,
      after: Seq | undefined,
      order: "asc" | "desc" = "asc",
    ) =>
      Actions.call(TranscriptApi.actions.read, {
        session,
        ...(after === undefined ? {} : { after }),
        where: { _tag: "In", field: "kind", values },
        order,
        limit: 1,
      });
    const {
      entries: [asked],
    } = yield* read(["wait-for-user"], undefined, "desc");
    if (asked === undefined) return undefined;
    const {
      entries: [ended],
    } = yield* read(["run-end"], asked.seq);
    if (
      ended === undefined ||
      (yield* decodeEnd(ended.data).pipe(Effect.orDie))._tag !== "WaitingForUser"
    )
      return undefined;
    const answered = yield* entriesAfter(session, ["input"], asked.seq).pipe(
      Stream.mapEffect(({ data }) => Effect.orDie(decodeInput(data))),
      Stream.filter(({ notice }) => notice !== true),
      hasAny,
    );
    return answered ? undefined : ended.seq;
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
