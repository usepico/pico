import { describe, expect, it } from "@effect/vitest";
import { length, logged, until, when } from "./ui/time.ts";

const at = (year: number, month: number, day: number, hour: number, minute: number) =>
  new Date(year, month - 1, day, hour, minute).getTime();

const now = at(2024, 3, 15, 9, 30);

describe("times", () => {
  it("name a time of today by its clock, and any other day by its day", () => {
    expect(when(at(2024, 3, 15, 8, 5), now)).toBe("08:05");
    expect(when(at(2024, 3, 14, 23, 59), now)).toBe("Yesterday 23:59");
    expect(when(at(2024, 3, 16, 0, 0), now)).toBe("Tomorrow 00:00");
    expect(when(at(2024, 3, 20, 7, 0), now)).toBe("Mar 20 07:00");
    expect(when(at(2023, 12, 30, 7, 0), now)).toBe("2023 Dec 30 07:00");
  });

  it("tell how long until a due time", () => {
    expect(until(now + 30_000, now)).toBe("in <1m");
    expect(until(now + 8 * 60_000 + 59_000, now)).toBe("in 8m");
    expect(until(at(2024, 3, 15, 23, 0), now)).toBe("at 23:00");
    expect(until(at(2024, 3, 16, 3, 0), now)).toBe("Tomorrow 03:00");
  });

  it("write a length to the second below an hour and to the minute above it", () => {
    expect(length(0)).toBe("0s");
    expect(length(59_999)).toBe("59s");
    expect(length(60_000)).toBe("1m 0s");
    expect(length(3_600_000)).toBe("1h");
    expect(length(3_660_000 + 59_000)).toBe("1h 1m");
    expect(logged(4_500)).toBe("4.5s");
    expect(logged(61_000)).toBe("1m 1s");
  });
});
