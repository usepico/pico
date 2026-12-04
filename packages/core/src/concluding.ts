import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";

export interface Concluding {
  readonly begin: Effect.Effect<void>;
  readonly end: Effect.Effect<void>;
  readonly drained: Effect.Effect<void>;
}

export const concluding: Effect.Effect<Concluding> = Effect.map(Latch.make(true), (idle) => {
  let calls = 0;
  return {
    begin: Effect.sync(() => {
      calls += 1;
      idle.closeUnsafe();
    }),
    end: Effect.sync(() => {
      calls -= 1;
      if (calls === 0) idle.openUnsafe();
    }),
    drained: idle.await,
  };
});
