import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import { CurrentRun, type RunRef, sameRun } from "./open-run.ts";

export const runFibers = Effect.gen(function* () {
  const fibers = yield* FiberMap.make<RunRef, void>();
  return {
    // FiberMap.run fails only once the layer has closed; the run then stays open for recovery.
    start: (run: RunRef, effect: Effect.Effect<void>) =>
      Effect.asVoid(Effect.exit(FiberMap.run(fibers, run, effect, { startImmediately: false }))),
    stop: (affected: (run: RunRef) => boolean) =>
      Effect.gen(function* () {
        const own = yield* CurrentRun;
        const targets = Array.from(fibers).flatMap(([run, fiber]) =>
          affected(run) && (own === undefined || !sameRun(own, run)) ? [fiber] : [],
        );
        yield* Effect.sync(() => targets.forEach((fiber) => fiber.interruptUnsafe()));
        yield* Effect.interruptible(Fiber.awaitAll(targets));
      }),
  };
});
