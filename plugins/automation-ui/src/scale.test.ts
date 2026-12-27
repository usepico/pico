import { describe, expect, it } from "@effect/vitest";
import { scaleOf, ticksOf } from "./ui/execution/scale.ts";

const minute = 60_000;

describe("the scale of a timeline", () => {
  // A step of a minute, a wait of 4 minutes, and a step of 3 minutes.
  const scale = scaleOf(0, 8 * minute, [
    [0, minute],
    [5 * minute, 8 * minute],
  ]);

  it("draws a long wait short and says how long it was", () => {
    const wait = scale.parts.find(({ cut }) => cut);
    expect(wait).toMatchObject({ a: minute, b: 5 * minute });
    expect((wait?.y ?? 0) - (wait?.x ?? 0)).toBeLessThan(15);
    expect(ticksOf(scale, 600).find(({ cut }) => cut)?.text).toBe("4m 0s");
  });

  it("answers the same time for a place and a place for a time", () => {
    expect(scale.at(0)).toBe(0);
    expect(scale.at(8 * minute)).toBeCloseTo(100);
    for (const time of [0.5 * minute, 6 * minute, 7.5 * minute])
      expect(scale.time(scale.at(time))).toBeCloseTo(time, 0);
  });

  it("draws a short wait as it is", () => {
    const short = scaleOf(0, 3 * minute, [
      [0, minute],
      [minute + 5_000, 3 * minute],
    ]);
    expect(short.parts.some(({ cut }) => cut)).toBe(false);
  });
});
