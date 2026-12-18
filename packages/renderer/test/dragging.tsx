// A drag fixture for happy-dom: a laid-out tree of drag sources, targets and splitters, and a
// pointer that drives it the way a browser does.
import { act } from "react";
import { afterAll, beforeAll, expect, vi } from "vitest";
import type * as Schema from "effect/Schema";
import { drag } from "@usepico/renderer/drag";
import { button, heard, recording } from "./recording.tsx";

// happy-dom lays nothing out, so an element's box is the sum of the absolute left and top its
// style and its ancestors' styles give, with the width and height its own style gives.
const boxOf = (element: Element) => {
  let left = 0;
  let top = 0;
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    if (!(at instanceof HTMLElement)) continue;
    left += Number.parseFloat(at.style.left) || 0;
    top += Number.parseFloat(at.style.top) || 0;
  }
  const own = element instanceof HTMLElement ? element.style : undefined;
  const width = Number.parseFloat(own?.width ?? "") || 0;
  const height = Number.parseFloat(own?.height ?? "") || 0;
  return new DOMRect(left, top, width, height);
};

export const laidOut = () => {
  const measured = Reflect.getOwnPropertyDescriptor(Element.prototype, "getBoundingClientRect");
  beforeAll(() => {
    Object.defineProperty(Element.prototype, "getBoundingClientRect", {
      configurable: true,
      value: function (this: Element) {
        return boxOf(this);
      },
    });
  });
  afterAll(() => {
    if (measured !== undefined)
      Object.defineProperty(Element.prototype, "getBoundingClientRect", measured);
  });
};

export const box = (left: number, top: number, width: number, height: number) => ({
  position: "absolute",
  left,
  top,
  width,
  height,
});

export const tab = (id: string, left: number, kind = "tab") => ({
  t: "Pressable",
  k: id,
  p: {
    onPress: { event: `press:${id}` },
    label: id,
    drag: { id, kind, ghost: { t: "Text", c: [`ghost ${id}`] } },
    style: box(left, 0, 100, 30),
  },
  c: [id],
});

export const pane = (id: string, left: number) => ({
  t: "View",
  k: id,
  p: { drop: { id, accepts: ["tab"], mode: "zones" }, style: box(left, 100, 300, 200) },
});

export const bar = (id: string, left: number, tabs: ReadonlyArray<Schema.Json>) => ({
  t: "View",
  k: id,
  p: { drop: { id, accepts: ["tab"], mode: "list", axis: "x" }, style: box(left, 60, 300, 30) },
  c: tabs,
});

// Panes A (0-300) and B (300-600) at y 100-300 under tab bars at y 60-90, a Space strip at y 0-30,
// a splitter at x 600 and one at y 320.
export const layout = (children: { readonly barA?: ReadonlyArray<Schema.Json> } = {}) => ({
  t: "View",
  p: { onDrag: { event: "drag" } },
  c: [
    {
      t: "View",
      k: "strip",
      p: { drop: { id: "strip", accepts: ["space"], mode: "list" }, style: box(0, 0, 300, 30) },
      c: [tab("S1", 0, "space"), tab("S2", 100, "space")],
    },
    bar("bar:A", 0, children.barA ?? [tab("tab:a1", 0)]),
    bar("bar:B", 300, [tab("tab:b1", 0), tab("tab:b2", 100), tab("tab:b3", 200)]),
    pane("pane:A", 0),
    pane("pane:B", 300),
    {
      t: "View",
      k: "splitter",
      p: { resize: { event: "split", axis: "x" }, style: box(600, 100, 6, 200) },
    },
    {
      t: "View",
      k: "splitter y",
      p: { resize: { event: "split y", axis: "y" }, style: box(0, 320, 300, 6) },
    },
  ],
});

// Pointer 1 is the primary pointer; any other is a second finger or pen.
export const pointer = (
  type: string,
  x: number,
  y: number,
  target: EventTarget = document,
  id = 1,
) =>
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      isPrimary: id === 1,
      button: 0,
      pointerId: id,
    }),
  );

// A browser draws between two pointer events, and dnd-kit reports a move only once React has
// drawn it.
const drawn = async (input: () => void) => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  try {
    await act(async () => input());
  } finally {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
  }
};

const centerOf = (element: Element) => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};

type Points = ReadonlyArray<readonly [number, number]>;

export const moves = async (...points: Points) => {
  for (const [x, y] of points) await drawn(() => pointer("pointermove", x, y));
};

// Presses on the element's center and moves through the points, without releasing.
export const hold = async (element: Element, ...points: Points) => {
  const start = centerOf(element);
  await drawn(() => pointer("pointerdown", start.x, start.y, element));
  await moves(...points);
};

export const release = (x: number, y: number) => drawn(() => pointer("pointerup", x, y));

export const escape = () =>
  drawn(() =>
    document.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Escape", code: "Escape" }),
    ),
  );

export const click = (element: HTMLElement) =>
  element.dispatchEvent(new MouseEvent("click", { bubbles: true }));

export const drags = () => heard().filter(([event]) => event === "drag");

export const settled = async (count: number) => {
  await vi.waitFor(() => expect(heard().length).toBeGreaterThanOrEqual(count));
  return heard();
};

export const over = (drop: string | null, at: object = {}) => [
  "drag",
  { type: "over", drag: "tab:a1", drop, ...at },
];

export const ghost = () =>
  [...document.body.children].find((child) => child.textContent?.startsWith("ghost ")) as
    | HTMLElement
    | undefined;

// Where the ghost's box starts: its left and top, moved by its transform.
export const ghostAt = (element: HTMLElement) => {
  const moved = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px/.exec(element.style.transform);
  return [
    Number.parseFloat(element.style.left) + Number(moved?.[1] ?? 0),
    Number.parseFloat(element.style.top) + Number(moved?.[2] ?? 0),
  ];
};

export const splitter = (container: HTMLElement, left: number, top: number) => {
  const found = [...container.querySelectorAll<HTMLElement>("div")].find(
    (each) => each.style.left === `${left}px` && each.style.top === `${top}px`,
  );
  if (found === undefined) throw new Error(`no splitter at ${left}, ${top}`);
  return found;
};

export const forcedCursor = () => document.head.textContent ?? "";

export const mounted = async (tree: Schema.Json = layout()) => {
  const { screen, redraw } = await recording(tree, undefined, drag);
  const a1 = await button(screen.container, "tab:a1");
  // dnd-kit's monitors subscribe in effects React may run after the tree first shows.
  await drawn(() => undefined);
  return { screen, redraw, a1 };
};
