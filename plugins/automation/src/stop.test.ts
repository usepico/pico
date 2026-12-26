import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { cutStepRunsAgain } from "../test/cut-step.ts";
import { started } from "../test/own-process.ts";
import { nth, tempDir, world } from "../test/pico.ts";

describe("a stop of pico", () => {
  it.live(
    "leaves an execution running: the step it cut runs again and the execution ends, after 12 executions ended",
    () => cutStepRunsAgain("SIGTERM"),
  );

  it.live("waits about a second for running steps, however many automations run them", () =>
    Effect.gen(function* () {
      const pico = yield* started(yield* tempDir);
      const steps = { lint: "beside", announce: "release", verify: "undone", watch: "scatter" };
      for (const [n, [step, automation]] of Object.entries(steps).entries()) {
        yield* pico.hold(step);
        yield* pico.start(nth(n), `acme/ci/${automation}`, { name: "a" });
        yield* pico.until(`${step} starts`);
      }
      expect(yield* pico.stop("SIGTERM")).toBeLessThan(2500);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves a compensation that waits for a sleeping child waiting", () =>
    Effect.gen(function* () {
      const { quiet, pico } = yield* world();
      yield* Effect.gen(function* () {
        const { start, until } = yield* pico();
        yield* start(nth(1), "acme/ci/unwind", { name: "a" });
        yield* until("lie-down ends");
        yield* quiet;
      }).pipe(Effect.scoped);
      const { ended, childOf, did } = yield* pico();
      expect(yield* ended(nth(1))).toMatchObject({ status: "failed", error: "no disk" });
      expect((yield* ended(yield* childOf(nth(1)))).status).toBe("succeeded");
      expect((yield* did).slice(-4)).toEqual(
        ["wake-up", "tidy"].flatMap((n) => [`${n} starts`, `${n} ends`]),
      );
    }).pipe(Effect.scoped),
  );
});
