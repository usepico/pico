import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { makeArrivals } from "@usepico/ui-page/arrivals";

const settle = Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow);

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

it.effect(
  "tells at once that a tab has a place its component has not finished with, until the component asks for the next or goes",
  () =>
    Effect.gen(function* () {
      const told: Array<string> = [];
      const arrivals = makeArrivals((tab, on) => void told.push(`${tab}:${on}`));
      const seen: Array<unknown> = [];
      const reading = yield* Effect.forkScoped(
        Stream.runForEach(arrivals.of("t1"), (at) =>
          Effect.sync(() => {
            seen.push(at);
            told.push("handled");
          }),
        ),
      );
      yield* Effect.yieldNow;
      arrivals.give("t1", { seq: 1 });
      expect(told).toStrictEqual(["t1:true"]);
      yield* settle;
      expect(told).toStrictEqual(["t1:true", "handled", "t1:false"]);

      arrivals.give("t1", { seq: 2 });
      arrivals.give("t1", { seq: 3 });
      yield* settle;
      expect(seen).toStrictEqual([{ seq: 1 }, { seq: 2 }, { seq: 3 }]);
      expect(told.slice(3).filter((each) => each === "t1:false")).toStrictEqual(["t1:false"]);
      expect(told.at(-1)).toBe("t1:false");
      arrivals.give("t1", { seq: 4 });
      expect(told.at(-1)).toBe("t1:true");
      yield* Fiber.interrupt(reading);
      expect(told.at(-1)).toBe("t1:false");
    }).pipe(Effect.scoped),
);

it.effect(
  "tells from the moment a place is given to a tab that is not reading, and not after it drops",
  () =>
    Effect.gen(function* () {
      const told: Array<string> = [];
      const arrivals = makeArrivals((tab, on) => void told.push(`${tab}:${on}`));
      arrivals.give("t1", { seq: 1 });
      arrivals.give("t1", { seq: 2 });
      expect(told).toStrictEqual(["t1:true"]);
      arrivals.drop("t1");
      expect(told.at(-1)).toBe("t1:false");

      arrivals.give("t2", { seq: 3 });
      const seen: Array<unknown> = [];
      yield* Effect.forkScoped(
        Stream.runForEach(arrivals.of("t2"), (at) => Effect.sync(() => void seen.push(at))),
      );
      yield* settle;
      expect(seen).toStrictEqual([{ seq: 3 }]);
      expect(told.at(-1)).toBe("t2:false");
      expect(told.filter((each) => each === "t2:false")).toHaveLength(1);
    }).pipe(Effect.scoped),
);
