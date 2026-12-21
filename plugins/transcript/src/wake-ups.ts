import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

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

export const watched = <A, R>(wakeUps: WakeUps, read: Effect.Effect<A, never, R>) =>
  Effect.map(wakeUps.register, (wakeUp) =>
    Stream.concat(Stream.succeed(undefined), Stream.fromQueue(wakeUp)).pipe(
      Stream.mapEffect(() => read),
      Stream.changes,
    ),
  );
