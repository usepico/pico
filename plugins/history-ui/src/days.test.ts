import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { dayOf } from "./ui/days.ts";

const zone = DateTime.zoneMakeNamedUnsafe("America/Los_Angeles");

const local = (year: number, month: number, day: number, hour = 12, minute = 0) =>
  DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      { year, month, day, hour, minute },
      { timeZone: "America/Los_Angeles", adjustForTimeZone: true },
    ),
  );

const labels = (now: number, times: ReadonlyArray<number>) =>
  times.map((time) => dayOf(time, now, zone).label);

describe("the day group of a time", () => {
  it("names today, yesterday, the earlier days of this month, other months of this year by name, and earlier years with the year", () => {
    const now = local(2026, 12, 31, 12);
    expect(
      labels(now, [
        local(2026, 12, 31, 0, 0),
        local(2026, 12, 30, 23, 59),
        local(2026, 12, 29, 12),
        local(2026, 12, 1, 0, 0),
        local(2026, 11, 3),
        local(2026, 1, 1, 0, 0),
        local(2025, 12, 31, 23, 59),
        local(2025, 8, 5),
      ]),
    ).toStrictEqual([
      "Today",
      "Yesterday",
      "Earlier in December",
      "Earlier in December",
      "November",
      "January",
      "December 2025",
      "August 2025",
    ]);
  });

  it("counts calendar days, so that a day of 23 or 25 hours is one day", () => {
    const springForward = local(2026, 3, 9, 0, 10);
    expect(
      labels(springForward, [local(2026, 3, 8, 0, 30), local(2026, 3, 7, 23, 50)]),
    ).toStrictEqual(["Yesterday", "Earlier in March"]);
    const fallBack = local(2026, 11, 2, 0, 10);
    expect(
      labels(fallBack, [local(2026, 11, 1, 0, 30), local(2026, 10, 31, 23, 50)]),
    ).toStrictEqual(["Yesterday", "October"]);
  });

  it("puts a time in the future in today, and reads yesterday across a new year", () => {
    const now = local(2027, 1, 1, 0, 5);
    expect(
      labels(now, [local(2027, 1, 2, 9), local(2026, 12, 31, 23, 59), local(2026, 12, 30)]),
    ).toStrictEqual(["Today", "Yesterday", "December 2026"]);
  });
});
