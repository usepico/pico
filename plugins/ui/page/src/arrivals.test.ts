import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { makeArrivals } from "@usepico/ui-page/arrivals";

const readOf = (arrivals: ReturnType<typeof makeArrivals>, tab: string, count: number) =>
  Effect.forkScoped(Stream.runCollect(Stream.take(arrivals.of(tab), count)));

it.effect(
  "keeps the newest place for a tab that is not reading yet and gives it once, to the first reader",
  () =>
    Effect.gen(function* () {
      const arrivals = makeArrivals();
      arrivals.give("t1", { seq: 1 });
      arrivals.give("t1", { seq: 2 });
      const first = yield* readOf(arrivals, "t1", 1);
      expect(yield* Fiber.join(first)).toStrictEqual([{ seq: 2 }]);
      const second = yield* Effect.forkScoped(Stream.runCollect(Stream.take(arrivals.of("t1"), 1)));
      yield* Effect.yieldNow;
      expect(second.pollUnsafe()).toBeUndefined();
      arrivals.give("t1", { seq: 3 });
      expect(yield* Fiber.join(second)).toStrictEqual([{ seq: 3 }]);
    }).pipe(Effect.scoped),
);

it.effect("sends the same place again each time it is given, and to the tab it names alone", () =>
  Effect.gen(function* () {
    const arrivals = makeArrivals();
    const reading = yield* readOf(arrivals, "t1", 2);
    const other = yield* readOf(arrivals, "t2", 1);
    yield* Effect.yieldNow;
    arrivals.give("t1", { seq: 5 });
    arrivals.give("t1", { seq: 5 });
    expect(yield* Fiber.join(reading)).toStrictEqual([{ seq: 5 }, { seq: 5 }]);
    yield* Effect.yieldNow;
    expect(other.pollUnsafe()).toBeUndefined();
  }).pipe(Effect.scoped),
);

it.effect("forgets the place of a tab that closes before its component reads", () =>
  Effect.gen(function* () {
    const arrivals = makeArrivals();
    arrivals.give("t1", { seq: 1 });
    arrivals.drop("t1");
    const reading = yield* readOf(arrivals, "t1", 1);
    yield* Effect.yieldNow;
    expect(reading.pollUnsafe()).toBeUndefined();
  }).pipe(Effect.scoped),
);
