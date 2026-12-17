import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { Archive, ModelResult, RunEnd } from "@usepico/loop/api";
import { type Entry, type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { Mark } from "./periods.ts";

const pageSize = 200;

const decodeEnd = Schema.decodeUnknownEffect(RunEnd);
const decodeResult = Schema.decodeUnknownEffect(ModelResult);
const decodeArchive = Schema.decodeUnknownEffect(Archive);

const markOf = ({ seq, kind, data }: Entry) =>
  Effect.gen(function* () {
    switch (kind) {
      case "run-start":
        return [{ seq, kind }] as const;
      case "run-end":
        return [{ seq, kind, end: yield* decodeEnd(data) }] as const;
      default: {
        const result = yield* decodeResult(data);
        if (result._tag !== "Reply") return [];
        const text = result.content
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("\n");
        return text === "" ? [] : [{ seq, kind: "reply", text } as const];
      }
    }
  });

export const marksAfter = (child: SessionId, after: Seq) =>
  Effect.gen(function* () {
    const marks: Array<Mark> = [];
    let from = after;
    while (true) {
      const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
        session: child,
        after: from,
        where: { _tag: "In", field: "kind", values: ["run-start", "run-end", "model-result"] },
        limit: pageSize,
      });
      for (const entry of entries) marks.push(...(yield* Effect.orDie(markOf(entry))));
      const last = entries.at(-1);
      if (last === undefined || entries.length < pageSize) return marks;
      from = last.seq;
    }
  });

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
    const { archived, since } = yield* Effect.orDie(decodeArchive(mark.data));
    return { seq: mark.seq, archived, cutoff: since ?? mark.seq };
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

export const wroteInput = (session: SessionId, key: string, after: Seq) =>
  Effect.gen(function* () {
    let from = after;
    while (true) {
      const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
        session,
        after: from,
        where: { _tag: "In", field: "kind", values: ["input"] },
        limit: pageSize,
      });
      if (entries.some((entry) => entry.key === key)) return true;
      const last = entries.at(-1);
      if (last === undefined || entries.length < pageSize) return false;
      from = last.seq;
    }
  });
