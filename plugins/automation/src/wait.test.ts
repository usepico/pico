import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { nth, world } from "../test/pico.ts";

const green = { _tag: "Ended", status: "succeeded", result: "green", error: null };

describe("pico/automation/wait", () => {
  it.effect(
    "answers the end once it is saved, for each of the ends, and the same at once when it is asked again, also after a restart",
    () =>
      Effect.gen(function* () {
        const { pico, quiet } = yield* world();
        const asked = [1, 2, 3].map(nth);
        const before = yield* Effect.gen(function* () {
          const { start, hold, release, until, wait, interrupt } = yield* pico();
          yield* hold("run-tests");
          yield* hold("announce");
          yield* start(nth(1), "acme/tests/run", { sha: "a" });
          yield* start(nth(2), "acme/ci/deploy", { name: "web-1" });
          yield* start(nth(3), "acme/ci/release", { name: "v1" });
          yield* until("run-tests a starts");
          yield* until("announce starts");
          const waiting = yield* Effect.forkChild(
            Effect.forEach(asked, (id) => wait(id, 86_400), { concurrency: "unbounded" }),
          );
          yield* interrupt(nth(3));
          yield* release("run-tests");
          return yield* Effect.raceFirst(Fiber.join(waiting), Effect.forever(quiet));
        }).pipe(Effect.scoped);
        const { wait } = yield* pico();
        const after = yield* Effect.forEach(asked, (id) => wait(id, 1));
        expect(before).toEqual([
          green,
          { _tag: "Ended", status: "failed", result: null, error: { host: "web-1", code: 7 } },
          { _tag: "Ended", status: "interrupted", result: null, error: null },
        ]);
        expect(after).toEqual(before);
      }).pipe(Effect.scoped),
  );

  it.effect("answers TimedOut after its timeout and stops nothing", () =>
    Effect.gen(function* () {
      const { pico, now, moveTo, quiet, newSleeps } = yield* world();
      const { start, hold, release, until, execution, wait } = yield* pico();
      yield* hold("run-tests");
      yield* start(nth(1), "acme/tests/run", { sha: "a" });
      yield* until("run-tests a starts");
      const sleeps = newSleeps(61_000, 95_000, 2);
      const waiting = yield* Effect.forkChild(wait(nth(1), 90));
      // The wait has its own timer and the kernel's, which ends 5 s later.
      yield* sleeps;
      yield* moveTo(now() + 89_000);
      yield* quiet;
      const early = waiting.pollUnsafe();
      yield* moveTo(now() + 1_000);
      const answer = yield* Fiber.join(waiting);
      const { status } = yield* execution(nth(1));
      yield* release("run-tests");
      expect(early).toBeUndefined();
      expect(answer).toEqual({ _tag: "TimedOut" });
      expect(status).toBe("running");
      expect(yield* Effect.raceFirst(wait(nth(1), 60), Effect.forever(quiet))).toEqual(green);
    }).pipe(Effect.scoped),
  );

  it.effect("answers NotFound for an id no execution has", () =>
    Effect.gen(function* () {
      const { pico } = yield* world();
      const { wait } = yield* pico();
      expect(yield* wait(nth(1), 60)).toEqual({ _tag: "NotFound" });
    }).pipe(Effect.scoped),
  );
});
