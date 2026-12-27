import { describe, expect, it } from "vitest";
import { Seq } from "@usepico/transcript/api";
import { noTurn, type OwnEntry, turnAfter } from "@usepico/loop/api";

type Step =
  | "ask"
  | "end:WaitingForUser"
  | "end:Done"
  | "end:Interrupted"
  | "notice"
  | "answer"
  | "start";

const entryOf = (step: Step, seq: number): OwnEntry => {
  const at = Seq.make(seq);
  if (step === "ask") return { seq: at, kind: "wait-for-user", data: {} };
  if (step === "start") return { seq: at, kind: "run-start", data: {} };
  if (step === "notice" || step === "answer") {
    return {
      seq: at,
      kind: "input",
      key: `01KDVDNAZ9GMVY4WD7SY5WWXH${seq % 10}` as never,
      data:
        step === "notice"
          ? { from: "acme/jobs" as never, text: "done", notice: true }
          : { from: "acme/ui" as never, text: "ok" },
    };
  }
  const tag = step.slice(4) as "Done";
  return { seq: at, kind: "run-end", data: { _tag: tag } };
};

const waiting = (...steps: ReadonlyArray<Step>) =>
  steps.reduce((turn, step, index) => turnAfter(turn, entryOf(step, index + 1)), noTurn).waiting;

describe("turnAfter", () => {
  it.each<[string, ReadonlyArray<Step>, number | null]>([
    ["a question and the run that ended on it", ["start", "ask", "end:WaitingForUser"], 3],
    ["a run that ended WaitingForUser without a question", ["start", "end:WaitingForUser"], null],
    ["a question in a run that ended Done", ["start", "ask", "end:Done"], null],
    ["a question in a run that was interrupted", ["start", "ask", "end:Interrupted"], null],
    ["a question while its run is open", ["start", "ask"], null],
    [
      "a notice that runs and ends Done",
      ["start", "ask", "end:WaitingForUser", "notice", "start", "end:Done"],
      3,
    ],
    [
      "a notice run that ends Interrupted",
      ["start", "ask", "end:WaitingForUser", "notice", "start", "end:Interrupted"],
      3,
    ],
    ["an answer", ["start", "ask", "end:WaitingForUser", "answer"], null],
    [
      "an answer that runs and ends Done",
      ["start", "ask", "end:WaitingForUser", "answer", "start", "end:Done"],
      null,
    ],
    [
      "a second question after a notice",
      ["start", "ask", "end:WaitingForUser", "notice", "start", "ask", "end:WaitingForUser"],
      7,
    ],
    [
      "a question after an answer",
      ["start", "ask", "end:WaitingForUser", "answer", "start", "ask", "end:WaitingForUser"],
      7,
    ],
    [
      "an answer before the run that asks has ended",
      ["start", "ask", "answer", "end:WaitingForUser"],
      null,
    ],
  ])("is waiting for the user, by the seq of the run-end, after %s", (_name, steps, wanted) => {
    expect(waiting(...steps)).toBe(wanted);
  });
});
