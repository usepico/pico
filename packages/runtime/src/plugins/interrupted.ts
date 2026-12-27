import * as Effect from "effect/Effect";

export const interruptedExit = 130;

let interrupted = false;

export const wasInterrupted = () => interrupted;

export const exitsOnInterrupt = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.onInterrupt(effect, () =>
    Effect.sync(() => {
      interrupted = true;
    }),
  );
