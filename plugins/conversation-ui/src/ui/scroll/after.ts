import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

export const after = (millis: number, run: () => void) => {
  const fiber = Effect.runFork(Effect.sleep(millis).pipe(Effect.andThen(Effect.sync(run))));
  return () => void Effect.runFork(Fiber.interrupt(fiber));
};
