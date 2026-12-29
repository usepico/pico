import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";

const batchWindow = "250 millis";
const safetyInterval = "5 seconds";

export const pulse = Queue.sliding<void>(1);

export const loop = (poked: Queue.Queue<void>, evaluate: (idle: boolean) => Effect.Effect<void>) =>
  Effect.forever(
    Effect.gen(function* () {
      const why = yield* Queue.take(poked).pipe(
        Effect.as("poked" as const),
        Effect.timeoutOption(safetyInterval),
        Effect.map(Option.getOrElse(() => "idle" as const)),
      );
      if (why === "poked") {
        yield* Effect.sleep(batchWindow);
        yield* Queue.clear(poked);
      }
      yield* evaluate(why === "idle");
    }),
  );
