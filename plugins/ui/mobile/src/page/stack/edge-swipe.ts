export interface Point {
  readonly x: number;
  readonly y: number;
  // Milliseconds, on the clock of the touch events.
  readonly at: number;
}

export type Swipe =
  | { readonly _tag: "None" }
  | { readonly _tag: "Watching"; readonly start: Point }
  | {
      readonly _tag: "Dragging";
      readonly start: Point;
      readonly last: Point;
      // Pixels per millisecond to the right.
      readonly velocity: number;
    };

export const none: Swipe = { _tag: "None" };

// Ionic's swipe back starts within 50 px of the edge, after 10 px, and completes past half the width
// or faster than 0.2 px/ms (core/src/utils/gesture/swipe-back.ts).
const edge = 50;
const slop = 10;
const fast = 0.2;
// A finger that rested this long before it left the screen has no speed.
const rested = 100;

export const down = (point: Point): Swipe =>
  point.x <= edge ? { _tag: "Watching", start: point } : none;

// A touch that first moves up, down or to the left scrolls the page and is never a swipe.
export const moved = (swipe: Swipe, point: Point): Swipe => {
  switch (swipe._tag) {
    case "None":
      return swipe;
    case "Watching": {
      const x = point.x - swipe.start.x;
      const y = Math.abs(point.y - swipe.start.y);
      if (Math.max(Math.abs(x), y) < slop) return swipe;
      return x > y ? { _tag: "Dragging", start: point, last: point, velocity: 0 } : none;
    }
    case "Dragging": {
      const time = point.at - swipe.last.at;
      return time <= 0
        ? swipe
        : { ...swipe, last: point, velocity: (point.x - swipe.last.x) / time };
    }
  }
};

// How far the page has followed the finger, as a share of its width.
export const progress = ({ start, last }: Swipe & { readonly _tag: "Dragging" }, width: number) =>
  Math.min(1, Math.max(0, (last.x - start.x) / width));

export const goesBack = (
  swipe: Swipe & { readonly _tag: "Dragging" },
  { width, at }: { readonly width: number; readonly at: number },
) => {
  const velocity = at - swipe.last.at > rested ? 0 : swipe.velocity;
  return velocity >= 0 && (velocity > fast || progress(swipe, width) > 0.5);
};
