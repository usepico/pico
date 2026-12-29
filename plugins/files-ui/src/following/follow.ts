import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";

const batchWindow = "250 millis";
const pollInterval = "5 seconds";

export const pulse = Queue.sliding<void>(1);

export const loop = <E>(
  poked: Queue.Queue<void>,
  evaluate: (polled: boolean) => Effect.Effect<boolean, E>,
  watched: boolean,
) =>
  Effect.gen(function* () {
    let held = watched;
    return yield* Effect.forever(
      Effect.gen(function* () {
        const woke = held
          ? yield* Queue.take(poked).pipe(Effect.as(true))
          : yield* Queue.take(poked).pipe(
              Effect.timeoutOption(pollInterval),
              Effect.map(Option.isSome),
            );
        if (woke) {
          yield* Effect.sleep(batchWindow);
          yield* Queue.clear(poked);
        }
        held = yield* evaluate(!woke);
      }),
    );
  });
