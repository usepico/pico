import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

export const isolated = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.flatMap(Effect.forkDetach(effect), Fiber.join);
