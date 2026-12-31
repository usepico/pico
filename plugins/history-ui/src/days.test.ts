// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { at, picoDouble, session, show, wait } from "../test/page.ts";

beforeAll(() => {
  vi.stubEnv("TZ", "America/Vancouver");
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const now = at(2026, 12, 31, 12, 0);
const ids = { speed: session(1) };

describe("the day groups of the History page", () => {
  it.effect(
    "moves a group from Today to Yesterday at midnight in an open page, and ages the labels",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* TestClock.setTime(at(2026, 12, 31, 23, 58));
        yield* pico.seed([[ids.speed, "Late work", at(2026, 12, 31, 23, 30), false, null]]);
        const page = yield* show(pico);
        expect(page.days().map(({ day, rows }) => [day, rows[0]?.line])).toStrictEqual([
          ["Today", "Late work No workspace 28m"],
        ]);
        yield* wait("3 minutes");
        expect(page.days().map(({ day, rows }) => [day, rows[0]?.line])).toStrictEqual([
          ["Yesterday", "Late work No workspace 31m"],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names today, yesterday, the earlier days of this month, other months of this year by name, and earlier years with the year",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* TestClock.setTime(now);
        const times = [
          at(2026, 12, 31, 0, 0),
          at(2026, 12, 30, 23, 59),
          at(2026, 12, 29, 12),
          at(2026, 12, 1, 0, 0),
          at(2026, 11, 3),
          at(2026, 1, 1, 0, 0),
          at(2025, 12, 31, 23, 59),
          at(2025, 8, 5),
        ];
        yield* pico.seed(
          times.map((time, n) => [session(n + 1), `Row ${n}`, time, false, null] as const),
        );
        const page = yield* show(pico);
        expect(page.days().map(({ day, rows }) => [day, rows.length])).toStrictEqual([
          ["Today", 1],
          ["Yesterday", 1],
          ["Earlier in December", 2],
          ["November", 1],
          ["January", 1],
          ["December 2025", 1],
          ["August 2025", 1],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("counts calendar days, so that a day of 23 hours is one day", () =>
    Effect.gen(function* () {
      const pico = picoDouble();
      const zone = "America/Los_Angeles";
      process.env["TZ"] = zone;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => void (process.env["TZ"] = "America/Vancouver")),
      );
      yield* TestClock.setTime(at(2026, 3, 9, 0, 10, zone));
      yield* pico.seed([
        [session(1), "Spring day", at(2026, 3, 8, 0, 30, zone), false, null],
        [session(2), "Before it", at(2026, 3, 7, 23, 50, zone), false, null],
      ]);
      const page = yield* show(pico);
      expect(page.days().map(({ day, rows }) => [day, rows[0]?.title])).toStrictEqual([
        ["Yesterday", "Spring day"],
        ["Earlier in March", "Before it"],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("puts a time in the future in Today, and reads Yesterday across a new year", () =>
    Effect.gen(function* () {
      const zone = "America/Los_Angeles";
      process.env["TZ"] = zone;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => void (process.env["TZ"] = "America/Vancouver")),
      );
      const later = picoDouble();
      yield* TestClock.setTime(at(2027, 1, 1, 0, 5, zone));
      yield* later.seed([
        [session(3), "Next day", at(2027, 1, 2, 9, 0, zone), false, null],
        [session(4), "New year's eve", at(2026, 12, 31, 23, 59, zone), false, null],
        [session(5), "Before it", at(2026, 12, 30, 12, 0, zone), false, null],
      ]);
      const next = yield* show(later);
      expect(next.days().map(({ day, rows }) => [day, rows[0]?.title])).toStrictEqual([
        ["Today", "Next day"],
        ["Yesterday", "New year's eve"],
        ["December 2026", "Before it"],
      ]);
    }).pipe(Effect.scoped),
  );
});
