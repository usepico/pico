import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import { loop, pulse } from "./follow.ts";
import { system } from "./system.ts";

it.live("keeps looking at its interval when the wall clock is set back an hour", () =>
  Effect.gen(function* () {
    const real = system.looks;
    system.looks = { file: 100, folder: 100 };
    yield* Effect.addFinalizer(() => Effect.sync(() => void (system.looks = real)));
    const clock = yield* Clock.Clock;
    let skew = 0;
    const wall: Clock.Clock = Object.assign(Object.create(clock) as Clock.Clock, {
      currentTimeMillis: Effect.sync(() => clock.currentTimeMillisUnsafe() - skew),
      currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe() - skew,
      currentTimeNanos: Effect.sync(
        () => clock.currentTimeNanosUnsafe() - BigInt(skew) * 1_000_000n,
      ),
      currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe() - BigInt(skew) * 1_000_000n,
    });
    let looks = 0;
    const poked = yield* pulse;
    const fiber = yield* Effect.forkScoped(
      loop(poked, "file", () =>
        Effect.sync(() => {
          looks++;
        }),
      ).pipe(Effect.provideService(Clock.Clock, wall)),
    );
    yield* Effect.sleep("30 millis");
    skew = 3_600_000;
    Queue.offerUnsafe(poked, undefined);
    const before = looks;
    yield* Effect.sleep("1200 millis");
    expect(looks - before).toBeGreaterThanOrEqual(3);
    yield* Fiber.interrupt(fiber);
  }),
);
