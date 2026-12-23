import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import * as TestClock from "effect/testing/TestClock";
import { newUlid } from "@usepico/ulid";

const newUlidAt = (time: number) => Effect.andThen(TestClock.setTime(time), newUlid);

describe("a new ULID", () => {
  // The first pair is the README example of ulid/javascript, the second the largest ULID of ulid/spec.
  it.effect.each([
    { time: 1469918176385, encoded: "01ARYZ6S41" },
    { time: 281474976710655, encoded: "7ZZZZZZZZZ" },
  ])("starts with its creation time $time as $encoded and is a ULID", ({ time, encoded }) =>
    Effect.gen(function* () {
      const id = yield* newUlidAt(time);
      expect(id.slice(0, 10)).toBe(encoded);
      expect(id).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u);
    }),
  );

  it.effect("sorts as a string after every ULID of an earlier millisecond", () =>
    Effect.gen(function* () {
      const ids = yield* Effect.forEach(
        [1469918176385, 1469918176415, 1469918176416, 1469918177385],
        newUlidAt,
      );
      expect([...new Set(ids)].toSorted()).toStrictEqual(ids);
    }),
  );

  it.effect("ends with 16 random characters drawn from all of Crockford's base32", () =>
    Effect.gen(function* () {
      const ids = yield* Effect.replicateEffect(newUlid, 100);
      expect(new Set(ids).size).toBe(100);
      expect([...new Set(ids.map((id) => id.slice(10)).join(""))].toSorted().join("")).toBe(
        "0123456789ABCDEFGHJKMNPQRSTVWXYZ",
      );
    }).pipe(Random.withSeed("ulid")),
  );
});
