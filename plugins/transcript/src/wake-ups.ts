import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";

export const makeWakeUps = Effect.sync(() => {
  const waiting = new Set<Queue.Queue<void>>();
  return {
    register: Effect.acquireRelease(
      Effect.tap(Queue.sliding<void>(1), (wakeUp) => Effect.sync(() => waiting.add(wakeUp))),
      (wakeUp) => Effect.sync(() => waiting.delete(wakeUp)),
    ),
    wake: Effect.sync(() => {
      for (const wakeUp of waiting) Queue.offerUnsafe(wakeUp, undefined);
    }),
  };
});

export type WakeUps = Effect.Success<typeof makeWakeUps>;
