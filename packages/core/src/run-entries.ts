import * as Schema from "effect/Schema";
import { type CallPart, type Entry, RunEnd, Seq } from "@pico/plugin-api";
import { callsOf } from "./core-apply.ts";

export const unansweredCalls = ([
  reply,
  ...after
]: ReadonlyArray<Entry>): ReadonlyArray<CallPart> => {
  if (reply?.kind !== "model-result" || reply.data._tag !== "Reply") return [];
  const answered = new Set(
    after.flatMap((entry) =>
      entry.kind === "action-result" && entry.data._tag === "Direct" ? [entry.data.call] : [],
    ),
  );
  return callsOf(reply.data).filter((call) => !answered.has(call.id));
};

export const RunMark = Schema.Union([
  Schema.Struct({ seq: Seq, kind: Schema.Literal("input") }),
  Schema.Struct({
    seq: Seq,
    kind: Schema.Literal("run-end"),
    runEnd: Schema.fromJsonString(RunEnd),
  }),
]);
export type RunMark = typeof RunMark.Type;

export interface RunMarks {
  readonly seen: Seq | undefined;
  readonly marks: ReadonlyArray<RunMark>;
}

export const hasWaitingInput = (runStart: Seq, { seen, marks }: RunMarks): boolean =>
  marks.some(
    (mark, at) =>
      mark.kind === "input" &&
      mark.seq > runStart &&
      mark.seq > (seen ?? runStart) &&
      !marks
        .slice(at + 1)
        .some((later) => later.kind === "run-end" && later.runEnd._tag === "Interrupted"),
  );
