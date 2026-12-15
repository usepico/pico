import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { jobRetry } from "@pico/plugin-shell/limits";

describe("a job call that fails", () => {
  it.effect("is tried again every 5 seconds 60 times, then every 60 seconds without end", () =>
    Effect.gen(function* () {
      let tries = 0;
      const failing = Effect.suspend(() => {
        tries++;
        return Effect.fail("pico/jobs is busy");
      });
      const retrying = yield* Effect.forkChild(Effect.retry(failing, { schedule: jobRetry }));
      const after = (seconds: number) =>
        Effect.andThen(
          TestClock.adjust(Duration.seconds(seconds)),
          Effect.sync(() => tries),
        );
      const counts = [yield* after(0), yield* after(300), yield* after(600), yield* after(86_400)];
      expect(counts).toStrictEqual([1, 61, 71, 71 + 1440]);
      expect(retrying.pollUnsafe()).toBeUndefined();
      yield* Fiber.interrupt(retrying);
    }),
  );
});
