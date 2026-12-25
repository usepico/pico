export interface Point {
  readonly x: number;
  readonly y: number;
  // Milliseconds, on the clock of the touch events.
  readonly at: number;
}

// Every point of a touch so far, oldest first.
type Trail = readonly [Point, ...ReadonlyArray<Point>];

export type Swipe =
  | { readonly _tag: "None" }
  | { readonly _tag: "Watching"; readonly trail: Trail }
  | { readonly _tag: "Dragging"; readonly trail: Trail };

export const none: Swipe = { _tag: "None" };

// Ionic's swipe back starts within 50 px of the edge, after 10 px, and completes past half the width
// or faster than 0.2 px/ms (core/src/utils/gesture/swipe-back.ts).
const edge = 50;
const slop = 10;
const fast = 0.2;
// Speed is the mean over this long before the last touch event, or since the event before it, and only
// since the finger turned back when it did. A finger that holds still often slips a pixel or two in one
// event, which is no direction.
const recent = 50;
// A finger that rested this long before it left the screen has no speed.
const rested = 100;

export const down = (point: Point): Swipe =>
  point.x <= edge ? { _tag: "Watching", trail: [point] } : none;

// A touch that first moves up, down or to the left scrolls the page and is never a swipe.
export const moved = (swipe: Swipe, point: Point): Swipe => {
  if (swipe._tag === "None") return swipe;
  const trail: Trail = [...swipe.trail, point];
  if (swipe._tag === "Dragging") return { _tag: "Dragging", trail };
  const x = point.x - trail[0].x;
  const y = Math.abs(point.y - trail[0].y);
  if (Math.max(Math.abs(x), y) < slop) return { _tag: "Watching", trail };
  return x > y ? { _tag: "Dragging", trail } : none;
};

type Dragging = Swipe & { readonly _tag: "Dragging" };

const lastOf = ({ trail }: Dragging) => trail.at(-1) ?? trail[0];

// How far the page has followed the finger, as a share of its width. It follows after the first 10 px.
export const progress = (swipe: Dragging, width: number) =>
  Math.min(1, Math.max(0, (lastOf(swipe).x - swipe.trail[0].x - slop) / width));

// Pixels per millisecond to the right.
const velocityOf = ({ trail }: Dragging) => {
  const last = trail.at(-1) ?? trail[0];
  const since = trail.filter(
    ({ at }, index) => index === trail.length - 2 || at >= last.at - recent,
  );
  const farthest = since.reduce((far, point) => (point.x > far.x ? point : far), last);
  const before = farthest.x - last.x > slop ? farthest : (since[0] ?? last);
  return (last.x - before.x) / Math.max(recent, last.at - before.at);
};

// A fast finger decides by its direction, any other by how far it took the page.
export const goesBack = (
  swipe: Dragging,
  { width, at }: { readonly width: number; readonly at: number },
) => {
  const velocity = at - lastOf(swipe).at > rested ? 0 : velocityOf(swipe);
  return Math.abs(velocity) > fast ? velocity > 0 : progress(swipe, width) > 0.5;
};
