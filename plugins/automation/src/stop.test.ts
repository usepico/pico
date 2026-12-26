import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { cutStepRunsAgain } from "../test/cut-step.ts";
import { ownProcess, started } from "../test/own-process.ts";
import { nth, tempDir, world } from "../test/pico.ts";
import { undoSleepsOn } from "../test/undo-sleeps.ts";

describe("a stop of pico", () => {
  it.live(
    "leaves an execution running: the step it cut runs again and the execution ends, after 12 executions ended",
    () => cutStepRunsAgain("SIGTERM"),
    ownProcess,
  );

  it.live(
    "leaves an execution running whose step waits for an action, which the stop ends first",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const first = yield* started(dir);
        yield* first.hold("head");
        yield* first.start(nth(1), "acme/ci/check", { repo: "pico" });
        yield* first.until("head pico for acme/ci");
        yield* first.stop("SIGTERM");
        const second = yield* started(dir);
        const found = yield* second.execution(nth(1));
        yield* second.release("head");
        expect(found.status).toBe("running");
        expect(yield* second.ended(nth(1))).toMatchObject({
          status: "succeeded",
          result: { head: "head-of-pico", tests: "green" },
        });
      }).pipe(Effect.scoped),
    ownProcess,
  );

  it.live(
    "leaves the undoing of an interrupted execution asleep in its child, and it finishes",
    () => undoSleepsOn("SIGTERM"),
    ownProcess,
  );

  it.live(
    "waits about a second for running steps, however many automations run them",
    () =>
      Effect.gen(function* () {
        const pico = yield* started(yield* tempDir);
        const steps = {
          lint: "beside",
          announce: "release",
          verify: "undone",
          watch: "scatter",
          mount: "halt",
        };
        for (const [n, [step, automation]] of Object.entries(steps).entries()) {
          yield* pico.hold(step);
          yield* pico.start(nth(n), `acme/ci/${automation}`, { name: "a" });
          yield* pico.until(`${step} starts`);
        }
        expect(yield* pico.stop("SIGTERM")).toBeLessThan(2500);
      }).pipe(Effect.scoped),
    ownProcess,
  );

  it.effect.each([
    { automation: "unwind", after: ["wake-up", "tidy"] },
    { automation: "revert", after: ["wake-up"] },
  ])(
    "leaves a compensation that waits for a sleeping child waiting: $automation",
    ({ automation, after }) =>
      Effect.gen(function* () {
        const { quiet, pico } = yield* world();
        yield* Effect.gen(function* () {
          const { start, until } = yield* pico();
          yield* start(nth(1), `acme/ci/${automation}`, { name: "5" });
          yield* until("lie-down ends");
          yield* quiet;
        }).pipe(Effect.scoped);
        const { ended, childOf, did } = yield* pico();
        expect(yield* ended(nth(1))).toMatchObject({ status: "failed", error: "no disk" });
        expect((yield* ended(yield* childOf(nth(1)))).status).toBe("succeeded");
        expect((yield* did).slice(-2 * after.length)).toEqual(
          after.flatMap((n) => [`${n} starts`, `${n} ends`]),
        );
      }).pipe(Effect.scoped),
  );
});
