import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import { system } from "./system.ts";

const batchWindow = "250 millis";

export const pulse = Queue.sliding<void>(1);

const millis = Effect.map(Clock.monotonicTimeNanos, (nanos) => Number(nanos / 1_000_000n));

export const loop = <E>(
  poked: Queue.Queue<void>,
  every: keyof typeof system.looks,
  evaluate: (full: boolean) => Effect.Effect<void, E>,
) =>
  Effect.gen(function* () {
    let lastFull = yield* millis;
    return yield* Effect.forever(
      Effect.gen(function* () {
        const remaining = Math.max(0, lastFull + system.looks[every] - (yield* millis));
        const woke = yield* Queue.take(poked).pipe(
          Effect.timeoutOption(remaining),
          Effect.map(Option.isSome),
        );
        if (woke) {
          yield* Effect.sleep(batchWindow);
          yield* Queue.clear(poked);
        }
        const full = !woke || (yield* millis) - lastFull >= system.looks[every];
        yield* evaluate(full);
        if (full) lastFull = yield* millis;
      }),
    );
  });
