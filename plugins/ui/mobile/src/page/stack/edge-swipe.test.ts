import { describe, expect, it } from "@effect/vitest";
import {
  down,
  goesBack,
  moved,
  none,
  type Point,
  progress,
  type Swipe,
} from "@usepico/ui-mobile/edge-swipe";

const width = 400;

const point = (x: number, y: number, at: number): Point => ({ x, y, at });

const traced = (first: Point, ...rest: ReadonlyArray<Point>): Swipe =>
  rest.reduce(moved, down(first));

// Whether a finger that made this trace and left the screen at that time goes back.
const lifted = (at: number, first: Point, ...rest: ReadonlyArray<Point>) => {
  const swipe = traced(first, ...rest);
  return swipe._tag === "Dragging" && goesBack(swipe, { width, at });
};

describe("a touch", () => {
  it("is a swipe back when it starts within 50 px of the left edge and first moves to the right by 10 px", () => {
    expect(traced(point(50, 300, 0), point(56, 300, 16))._tag).toBe("Watching");
    expect(traced(point(50, 300, 0), point(56, 300, 16), point(61, 302, 32))._tag).toBe("Dragging");
    expect(traced(point(51, 300, 0), point(90, 300, 16))).toStrictEqual(none);
  });

  it("stays a scroll once it first moved more up or down than right, or to the left, wherever it goes next", () => {
    const far = point(300, 300, 48);
    expect(traced(point(20, 300, 0), point(26, 312, 16), far)).toStrictEqual(none);
    expect(traced(point(20, 300, 0), point(28, 289, 16), far)).toStrictEqual(none);
    expect(traced(point(20, 300, 0), point(8, 300, 16), far)).toStrictEqual(none);
  });

  it("moves the page by as much as the finger moved after its first 10 px, no further than the page's own place and width", () => {
    const at = (x: number) => {
      const swipe = traced(point(10, 300, 0), point(30, 300, 16), point(x, 340, 32));
      return swipe._tag === "Dragging" ? progress(swipe, width) : undefined;
    };
    expect([at(120), at(12), at(900)]).toStrictEqual([0.25, 0, 1]);
  });
});

describe("a swipe that ends", () => {
  it("goes back past half the width, however slow, and not before", () => {
    const slowly = (x: number) =>
      lifted(3000, point(10, 300, 0), point(30, 300, 100), point(x, 300, 2000));
    expect([slowly(240), slowly(220)]).toStrictEqual([true, false]);
  });

  it("goes back before half the width when it is faster than 0.2 px/ms, unless the finger rested before it left", () => {
    const quickly = (at: number) =>
      lifted(at, point(10, 300, 0), point(30, 300, 20), point(80, 300, 100));
    expect([quickly(110), quickly(160), quickly(260)]).toStrictEqual([true, true, false]);
  });

  it("goes back after a flick from the edge of the screen that made one touch move", () => {
    const flick = (x: number) => lifted(110, point(x, 300, 0), point(x + 83, 300, 36));
    expect([flick(0), flick(2), flick(10)]).toStrictEqual([true, true, true]);
    // As far, and too slow.
    expect(lifted(510, point(2, 300, 0), point(85, 300, 500))).toBe(false);
  });

  // Slowly to 90% of the width, and from there as given.
  const heldAt390 = [point(10, 300, 0), point(30, 300, 20), point(390, 300, 1000)] as const;

  it("does not go back when the finger was moving to the left", () => {
    // 0.5 px/ms, in the touch events of a 120 Hz screen.
    const left = [1, 2, 3, 4, 5, 6].map((n) => point(390 - 4 * n, 300, 1000 + 8 * n));
    expect(lifted(1050, ...heldAt390, ...left)).toBe(false);
  });

  it("does not go back when the finger turned quickly to the left just before it left", () => {
    const right = [point(10, 300, 0), point(30, 300, 16), point(190, 300, 32)] as const;
    expect(lifted(70, ...right, point(350, 300, 48), point(310, 300, 64))).toBe(false);
    // The same flick without the turn, and with a slip at its end.
    expect(lifted(70, ...right)).toBe(true);
    expect(lifted(50, ...right, point(188, 300, 48))).toBe(true);
  });

  it("goes back past half the width when the finger slipped to the left by a pixel or two as it left", () => {
    expect(lifted(1010, ...heldAt390, point(389, 300, 1008))).toBe(true);
    expect(lifted(1070, ...heldAt390, point(390, 301, 1060), point(388, 301, 1068))).toBe(true);
  });
});
