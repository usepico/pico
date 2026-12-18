import { getScrollableAncestors } from "@dnd-kit/core";
import type { RefObject } from "react";
import type { Drop } from "./gestures.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

type Zone = "left" | "right" | "top" | "bottom" | "center";

export interface Hit {
  readonly drop: string;
  readonly zone?: Zone;
  readonly index?: number;
}

export interface Target {
  readonly element: RefObject<HTMLElement | null>;
  readonly drop: RefObject<Drop | undefined>;
}

const edge = 0.28;

const zoneAt = (rect: DOMRect, { x, y }: Point): Zone => {
  const edges: ReadonlyArray<readonly [Zone, number]> = [
    ["left", (x - rect.left) / rect.width],
    ["right", (rect.right - x) / rect.width],
    ["top", (y - rect.top) / rect.height],
    ["bottom", (rect.bottom - y) / rect.height],
  ];
  const [zone, fraction] = edges.reduce((near, each) => (each[1] < near[1] ? each : near));
  return fraction < edge ? zone : "center";
};

const indexAt = (element: Element, { x, y }: Point, axis: "x" | "y") =>
  [...element.children].filter((child) => {
    const rect = child.getBoundingClientRect();
    return axis === "x" ? rect.left + rect.width / 2 < x : rect.top + rect.height / 2 < y;
  }).length;

export const hitOf = (drop: Drop, element: Element, at: Point): Hit => {
  switch (drop.mode) {
    case "zones":
      return { drop: drop.id, zone: zoneAt(element.getBoundingClientRect(), at) };
    case "list":
      return { drop: drop.id, index: indexAt(element, at, drop.axis ?? "x") };
    case "plain":
      return { drop: drop.id };
  }
};

export const within = (rect: DOMRect, { x, y }: Point) =>
  x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;

// A target shows only inside the scroll views around it, so a list that overflows its scroll view
// takes no pointer outside it.
const shows = (element: Element, at: Point) =>
  within(element.getBoundingClientRect(), at) &&
  getScrollableAncestors(element).every((around) => within(around.getBoundingClientRect(), at));

// The innermost target that takes the kind: the smallest that shows at the point.
export const targetAt = (targets: Set<Target>, kind: string, at: Point) => {
  let found: { readonly drop: Drop; readonly element: Element; readonly area: number } | undefined;
  for (const target of targets) {
    const drop = target.drop.current;
    const element = target.element.current;
    if (drop === undefined || element === null || !drop.accepts.includes(kind)) continue;
    if (!shows(element, at)) continue;
    const { width, height } = element.getBoundingClientRect();
    if (found === undefined || width * height < found.area)
      found = { drop, element, area: width * height };
  }
  return found;
};
