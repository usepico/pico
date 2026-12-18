import { getScrollableAncestors } from "@dnd-kit/core";
import type { Drop } from "./gestures.ts";
import { type Box, indexAt, type Point, type Zone, zoneAt } from "./zones.ts";

export interface Hit {
  readonly drop: string;
  readonly zone?: Zone;
  readonly index?: number;
}

export interface Candidate {
  readonly drop: Drop;
  readonly element: Element;
}

export const hitOf = ({ drop, element }: Candidate, at: Point): Hit => {
  switch (drop.mode) {
    case "zones":
      return { drop: drop.id, zone: zoneAt(element.getBoundingClientRect(), at) };
    case "list": {
      const children = [...element.children].map((child) => child.getBoundingClientRect());
      const reversed = getComputedStyle(element).flexDirection.endsWith("-reverse");
      return { drop: drop.id, index: indexAt(children, at, drop.axis ?? "x", reversed) };
    }
    case "plain":
      return { drop: drop.id };
  }
};

const within = (rect: Box, { x, y }: Point) =>
  x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;

// A target shows only inside the scroll views around it, so a list that overflows its scroll view
// takes no pointer outside it.
const shows = (element: Element, at: Point) =>
  within(element.getBoundingClientRect(), at) &&
  getScrollableAncestors(element).every((around) => within(around.getBoundingClientRect(), at));

export const targetAt = (candidates: ReadonlyArray<Candidate>, kind: string, at: Point) => {
  let found: { readonly candidate: Candidate; readonly area: number } | undefined;
  for (const candidate of candidates) {
    if (!candidate.drop.accepts.includes(kind)) continue;
    if (!shows(candidate.element, at)) continue;
    const { width, height } = candidate.element.getBoundingClientRect();
    if (found === undefined || width * height < found.area)
      found = { candidate, area: width * height };
  }
  return found?.candidate;
};
