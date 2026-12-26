import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ownProcess, started } from "../test/own-process.ts";
import { cutStepRunsAgain } from "../test/cut-step.ts";
import { nth, tempDir } from "../test/pico.ts";
import { undoSleepsOn } from "../test/undo-sleeps.ts";

const check = "acme/ci/check";
const count = (lines: ReadonlyArray<string>, line: string) =>
  lines.filter((each) => each === line).length;

describe("after pico was killed", () => {
  it.live(
    "a step it cut runs again and its execution ends, after 12 executions ended; the step done before does not run again",
    () => cutStepRunsAgain("SIGKILL"),
    ownProcess,
  );

  it.live(
    "a DurableClock wakes at the time it was set for",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const first = yield* started(dir);
        yield* first.start(nth(1), "acme/ci/nap", { seconds: 4 });
        yield* first.until("lie-down ends");
        yield* Effect.sleep("2 seconds");
        yield* first.stop("SIGKILL");
        const second = yield* started(dir);
        yield* second.ended(nth(1));
        const lines = yield* second.lines;
        const at = (line: string) => lines.find(({ did }) => did === line)?.at ?? 0;
        const slept = at("wake-up starts") - at("lie-down ends");
        expect(slept).toBeGreaterThanOrEqual(4000);
        expect(slept).toBeLessThan(5500);
        expect(lines.filter(({ did }) => did === "lie-down starts")).toHaveLength(1);
      }).pipe(Effect.scoped),
    ownProcess,
  );

  it.live(
    "a compensation cut by the kill runs again, one that finished does not, and the execution ends interrupted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const first = yield* started(dir);
        yield* first.hold("announce");
        yield* first.hold("untag");
        yield* first.start(nth(1), "acme/ci/release", { name: "v1" });
        yield* first.until("announce starts");
        yield* first.interrupt(nth(1));
        yield* first.until("untag starts");
        yield* first.stop("SIGKILL");
        yield* first.release("untag");
        const second = yield* started(dir);
        const ended = yield* second.ended(nth(1));
        expect(ended.status).toBe("interrupted");
        expect(yield* second.did).toEqual([
          "tag starts",
          "tag ends",
          "upload starts",
          "upload ends",
          "announce starts",
          "unpublish starts",
          "unpublish ends",
          "untag starts",
          "untag starts",
          "untag ends",
        ]);
      }).pipe(Effect.scoped),
    ownProcess,
  );

  it.live(
    "the undoing of an interrupted execution that sleeps in its child finishes",
    () => undoSleepsOn("SIGKILL"),
    ownProcess,
  );

  it.live(
    "an interrupt answered right before the kill still ends the parent and its child",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const first = yield* started(dir);
        yield* first.hold("run-tests");
        yield* first.start(nth(1), check, { repo: "pico" });
        yield* first.until("run-tests head-of-pico starts");
        const answer = yield* first.interrupt(nth(1));
        yield* first.stop("SIGKILL");
        yield* first.release("run-tests");
        const second = yield* started(dir);
        const child = yield* second.childOf(nth(1));
        const ends = [yield* second.ended(nth(1)), yield* second.ended(child)];
        expect(answer).toEqual({ _tag: "Interrupting" });
        expect(ends.map(({ status }) => status)).toEqual(["interrupted", "interrupted"]);
        const lines = yield* second.did;
        expect(count(lines, "run-tests head-of-pico ends")).toBe(0);
        expect(count(lines, "undo-head pico ends")).toBe(1);
      }).pipe(Effect.scoped),
    ownProcess,
  );
});
