import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Queue from "effect/Queue";
import type { SessionId } from "@pico/plugin-api";

export const wakeUps = Effect.gen(function* () {
  const tails = new Map<Queue.Queue<void>, SessionId | undefined>();
  const reads = yield* FiberSet.make();
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const wakeUp of tails.keys()) Queue.shutdownUnsafe(wakeUp);
    }),
  );
  return {
    register: (session: SessionId | undefined) =>
      Effect.acquireRelease(
        Effect.tap(Queue.sliding<void>(1), (wakeUp) =>
          Effect.sync(() => tails.set(wakeUp, session)),
        ),
        (wakeUp) => Effect.sync(() => tails.delete(wakeUp)),
      ),
    wake: (session: SessionId) =>
      Effect.sync(() => {
        for (const [wakeUp, only] of tails)
          if (only === undefined || only === session) Queue.offerUnsafe(wakeUp, undefined);
      }),
    whileOpen: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.flatMap(FiberSet.run(reads, effect), (read) =>
          Effect.onInterrupt(restore(Fiber.join(read)), () => Fiber.interrupt(read)),
        ),
      ),
  };
});
