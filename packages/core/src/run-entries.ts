import * as Schema from "effect/Schema";
import { type CallId, type Entry, RunEnd, Seq } from "@pico/plugin-api";
import { callsOf } from "./core-apply.ts";

export const unansweredCalls = (entries: ReadonlyArray<Entry>): ReadonlyArray<CallId> => {
  const at = entries.findLastIndex(
    (entry) => entry.kind === "model-result" && entry.data._tag === "Reply",
  );
  const reply = entries[at];
  if (reply?.kind !== "model-result" || reply.data._tag !== "Reply") return [];
  const answered = new Set(
    entries
      .slice(at + 1)
      .flatMap((entry) =>
        entry.kind === "action-result" && entry.data._tag === "Direct" ? [entry.data.call] : [],
      ),
  );
  return callsOf(reply.data)
    .map((call) => call.id)
    .filter((call) => !answered.has(call));
};

export const RunMark = Schema.Union([
  Schema.Struct({ seq: Seq, kind: Schema.Literal("input") }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("model-result"), seen: Seq }),
  Schema.Struct({
    seq: Seq,
    kind: Schema.Literal("run-end"),
    runEnd: Schema.fromJsonString(RunEnd),
  }),
]);
export type RunMark = typeof RunMark.Type;

export const hasWaitingInput = (runStart: Seq, marks: ReadonlyArray<RunMark>): boolean => {
  const result = marks.findLast((mark) => mark.kind === "model-result");
  const seen = result?.kind === "model-result" ? result.seen : runStart;
  return marks.some(
    (mark, at) =>
      mark.kind === "input" &&
      mark.seq > runStart &&
      mark.seq > seen &&
      !marks
        .slice(at + 1)
        .some((later) => later.kind === "run-end" && later.runEnd._tag === "Interrupted"),
  );
};
