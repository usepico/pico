// A clock that stands still until the test moves it. Every sleep due by the new time then ends at
// once, as the timers of a machine do when it wakes.
import type * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

export const handClock = (from: number) => {
  let millis = from;
  const sleeps = new Set<{ readonly at: number; readonly woken: Deferred.Deferred<void> }>();
  const asked: number[] = [];
  const nanos = () => BigInt(millis) * 1_000_000n;
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => millis,
    currentTimeMillis: Effect.sync(() => millis),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: (duration) =>
      Effect.suspend(() => {
        const sleep = {
          at: millis + Duration.toMillis(duration),
          woken: Deferred.makeUnsafe<void>(),
        };
        if (sleep.at <= millis) return Effect.yieldNow;
        asked.push(Duration.toMillis(duration));
        sleeps.add(sleep);
        return Effect.ensuring(
          Deferred.await(sleep.woken),
          Effect.sync(() => sleeps.delete(sleep)),
        );
      }),
  };
  const moveTo = (to: number) =>
    Effect.suspend(() => {
      millis = to;
      return Effect.forEach(
        [...sleeps].filter(({ at }) => at <= millis),
        ({ woken }) => Deferred.succeed(woken, undefined),
        { discard: true },
      );
    });
  return {
    clock,
    moveTo,
    now: () => millis,
    sleeping: () => sleeps.size,
    sleepsAsked: () => {
      const seen = asked.length;
      return (length: number) => asked.slice(seen).filter((millis) => millis === length).length;
    },
  };
};
