// @vitest-environment happy-dom
import { Platform } from "react-native";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type * as Schema from "effect/Schema";
import { drag } from "@usepico/renderer/drag";
import { rgba } from "../test/daemon.tsx";
import { button, forgetHeard, heard, plain, recorders, recording } from "../test/recording.tsx";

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
afterEach(() => {
  forgetHeard();
  vi.useRealTimers();
});

const box = (left: number, top: number, width: number, height: number) => ({
  position: "absolute",
  left,
  top,
  width,
  height,
});

const tab = (id: string, left: number, kind = "tab") => ({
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

const pane = (id: string, left: number) => ({
  t: "View",
  k: id,
  p: { drop: { id, accepts: ["tab"], mode: "zones" }, style: box(left, 100, 300, 200) },
});

const bar = (id: string, left: number, tabs: ReadonlyArray<Schema.Json>) => ({
  t: "View",
  k: id,
  p: { drop: { id, accepts: ["tab"], mode: "list", axis: "x" }, style: box(left, 60, 300, 30) },
  c: tabs,
});

// Panes A (0-300) and B (300-600) at y 100-300 under tab bars at y 60-90, a Space strip at y 0-30,
// a splitter at x 600 and one at y 320.
const layout = (children: { readonly barA?: ReadonlyArray<Schema.Json> } = {}) => ({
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
const pointer = (type: string, x: number, y: number, target: EventTarget = document, id = 1) =>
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

const centerOf = (element: Element) => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};

// Presses on the element's center and moves through the points, without releasing.
const hold = (element: Element, ...points: ReadonlyArray<readonly [number, number]>) => {
  const start = centerOf(element);
  pointer("pointerdown", start.x, start.y, element);
  for (const [x, y] of points) pointer("pointermove", x, y);
};

const release = (x: number, y: number) => pointer("pointerup", x, y);

const escape = () =>
  document.dispatchEvent(
    new KeyboardEvent("keydown", { bubbles: true, key: "Escape", code: "Escape" }),
  );

const drags = () => heard().filter(([event]) => event === "drag");
const settled = async (count: number) => {
  await vi.waitFor(() => expect(heard().length).toBeGreaterThanOrEqual(count));
  return heard();
};

const ghost = () =>
  [...document.body.children].find((child) => child.textContent?.startsWith("ghost ")) as
    | HTMLElement
    | undefined;

const mounted = async (tree: Schema.Json = layout()) => {
  const { screen, redraw } = await recording(tree, undefined, drag);
  const a1 = await button(screen.container, "tab:a1");
  return { screen, redraw, a1 };
};

it("presses a source that moved 3 px, and starts no drag", async () => {
  const { screen, a1 } = await mounted();
  hold(a1, [53, 75]);
  release(53, 75);
  a1.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await vi.waitFor(() => expect(heard()).toHaveLength(1));
  expect(heard()).toEqual([["press:tab:a1", plain]]);
  screen.unmount();
});

it("starts a drag once the pointer passes 5 px, and only once", async () => {
  const { screen, a1 } = await mounted();
  hold(a1, [54, 75]);
  await Promise.resolve();
  expect(drags()).toEqual([]);
  pointer("pointermove", 60, 75);
  pointer("pointermove", 62, 75);
  await settled(1);
  expect(drags()[0]).toEqual(["drag", { type: "start", drag: "tab:a1", kind: "tab" }]);
  expect(drags().filter(([, value]) => JSON.stringify(value).includes('"start"'))).toHaveLength(1);
  escape();
  screen.unmount();
});

const over = (drop: string | null, at: object = {}) => [
  "drag",
  { type: "over", drag: "tab:a1", drop, ...at },
];

it("tells the onDrag above the source each zone of a pane it crosses once, and drops on the last", async () => {
  const { screen, a1 } = await mounted();
  hold(a1, [60, 75], [330, 200], [335, 200], [450, 200], [455, 205], [570, 200]);
  release(570, 200);
  a1.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await settled(6);
  expect(heard()).toEqual([
    ["drag", { type: "start", drag: "tab:a1", kind: "tab" }],
    over("bar:A", { index: 1 }),
    over("pane:B", { zone: "left" }),
    over("pane:B", { zone: "center" }),
    over("pane:B", { zone: "right" }),
    ["drag", { type: "drop", drag: "tab:a1", drop: "pane:B", zone: "right" }],
  ]);
  screen.unmount();
});

const overs = (drop: string) =>
  drags()
    .map(([, value]) => value)
    .filter((value) => JSON.stringify(value).includes(`"drop":"${drop}"`));

it("tells the top and bottom zones of a pane", async () => {
  const { screen, a1 } = await mounted();
  hold(a1, [60, 75], [450, 120], [450, 280]);
  release(450, 280);
  await settled(5);
  expect(overs("pane:B")).toEqual([
    { type: "over", drag: "tab:a1", drop: "pane:B", zone: "top" },
    { type: "over", drag: "tab:a1", drop: "pane:B", zone: "bottom" },
    { type: "drop", drag: "tab:a1", drop: "pane:B", zone: "bottom" },
  ]);
  screen.unmount();
});

it("tells the index in a list as the pointer passes the middle of each child, and drops there", async () => {
  const { screen, a1 } = await mounted();
  hold(a1, [60, 75], [310, 75], [345, 75], [360, 75], [460, 75], [560, 75]);
  release(560, 75);
  await settled(7);
  expect(
    overs("bar:B").map((value) => [
      Reflect.get(Object(value), "type"),
      Reflect.get(Object(value), "index"),
    ]),
  ).toEqual([
    ["over", 0],
    ["over", 1],
    ["over", 2],
    ["over", 3],
    ["drop", 3],
  ]);
  screen.unmount();
});

it("passes over a target that does not take the source's kind", async () => {
  const { screen } = await mounted();
  const s1 = await button(screen.container, "S1");
  hold(s1, [60, 15], [400, 75], [160, 15]);
  release(160, 15);
  await settled(5);
  expect(heard()).toEqual([
    ["drag", { type: "start", drag: "S1", kind: "space" }],
    ["drag", { type: "over", drag: "S1", drop: "strip", index: 1 }],
    ["drag", { type: "over", drag: "S1", drop: null }],
    ["drag", { type: "over", drag: "S1", drop: "strip", index: 2 }],
    ["drag", { type: "drop", drag: "S1", drop: "strip", index: 2 }],
  ]);
  screen.unmount();
});

it("cancels a drag released over no target that takes it", async () => {
  const { screen, a1 } = await mounted();
  hold(a1, [60, 75], [650, 400]);
  release(650, 400);
  await settled(4);
  expect(heard().slice(2)).toEqual([
    ["drag", { type: "over", drag: "tab:a1", drop: null }],
    ["drag", { type: "cancel", drag: "tab:a1" }],
  ]);
  screen.unmount();
});

it("draws the source's ghost 12 px right of and 10 px below the pointer until the drop", async () => {
  const { screen, a1 } = await mounted();
  hold(a1, [60, 75], [400, 200]);
  const shown = await vi.waitFor(() => {
    const found = ghost();
    if (found === undefined) throw new Error("no ghost");
    return found;
  });
  expect(shown.textContent).toBe("ghost tab:a1");
  expect([shown.style.left, shown.style.top]).toEqual(["412px", "210px"]);
  pointer("pointermove", 420, 230);
  expect([shown.style.left, shown.style.top]).toEqual(["432px", "240px"]);
  release(420, 230);
  await vi.waitFor(() => expect(ghost()).toBeUndefined());
  screen.unmount();
});

const click = (element: HTMLElement) =>
  element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
// dnd-kit swallows clicks until 50 ms after a drag ends, on a timer that runs on the clock this
// moves.
const timed = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
const waited = (millis: number) => vi.advanceTimersByTime(millis);

it("cancels on Escape and removes the ghost, and a click 300 ms after it presses", async () => {
  const { screen, a1 } = await mounted();
  timed();
  hold(a1, [60, 75], [400, 200]);
  await vi.waitFor(() => expect(ghost()).toBeDefined());
  escape();
  await vi.waitFor(() => expect(ghost()).toBeUndefined());
  release(400, 200);
  waited(300);
  click(a1);
  await settled(5);
  expect(
    heard().map(([event, value]) =>
      event === "drag" ? Reflect.get(Object(value), "type") : event,
    ),
  ).toEqual(["start", "over", "over", "cancel", "press:tab:a1"]);
  screen.unmount();
});

it("drops a source back where it was without pressing it, and presses it on a click 300 ms later", async () => {
  const { screen, a1 } = await mounted();
  timed();
  hold(a1, [60, 75], [50, 75]);
  release(50, 75);
  a1.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await settled(4);
  waited(300);
  click(a1);
  await settled(5);
  expect(heard()).toEqual([
    ["drag", { type: "start", drag: "tab:a1", kind: "tab" }],
    over("bar:A", { index: 1 }),
    over("bar:A", { index: 0 }),
    ["drag", { type: "drop", drag: "tab:a1", drop: "bar:A", index: 0 }],
    ["press:tab:a1", plain],
  ]);
  screen.unmount();
});

const splitter = (container: HTMLElement, left: number, top: number) => {
  const found = [...container.querySelectorAll<HTMLElement>("div")].find(
    (each) => each.style.left === `${left}px` && each.style.top === `${top}px`,
  );
  if (found === undefined) throw new Error(`no splitter at ${left}, ${top}`);
  return found;
};
const forcedCursor = () => document.head.textContent ?? "";

it("tells a splitter how far it moved since the drag began, forces the resize cursor meanwhile, and ends it", async () => {
  const { screen } = await mounted();
  hold(splitter(screen.container, 600, 100), [609, 200], [650, 200], [723, 210]);
  await settled(3);
  expect(forcedCursor()).toContain("cursor: col-resize !important");
  release(723, 210);
  await settled(4);
  expect(heard()).toEqual([
    ["split", { delta: 6, end: false }],
    ["split", { delta: 47, end: false }],
    ["split", { delta: 120, end: false }],
    ["split", { delta: 120, end: true }],
  ]);
  expect(forcedCursor()).not.toContain("resize");
  screen.unmount();
});

it("forces the row-resize cursor for a splitter on y, and ends a splitter's drag on Escape where it began", async () => {
  const { screen } = await mounted();
  hold(splitter(screen.container, 0, 320), [150, 330], [150, 400]);
  await settled(2);
  expect(forcedCursor()).toContain("cursor: row-resize !important");
  escape();
  await settled(3);
  expect(heard()).toEqual([
    ["split y", { delta: 7, end: false }],
    ["split y", { delta: 77, end: false }],
    ["split y", { delta: 0, end: true }],
  ]);
  expect(forcedCursor()).not.toContain("resize");
  release(150, 400);
  screen.unmount();
});

it("keeps a drag going when its source leaves the tree, and drops it under the source's id", async () => {
  const { screen, redraw, a1 } = await mounted();
  hold(a1, [60, 75]);
  await settled(2);
  redraw(layout({ barA: [] }));
  await vi.waitFor(() =>
    expect(screen.container.querySelector('[aria-label="tab:a1"]')).toBeNull(),
  );
  pointer("pointermove", 450, 200);
  release(450, 200);
  await settled(4);
  expect(heard().slice(2)).toEqual([
    over("pane:B", { zone: "center" }),
    ["drag", { type: "drop", drag: "tab:a1", drop: "pane:B", zone: "center" }],
  ]);
  screen.unmount();
});

it("drags nothing for a source with no onDrag above it, and presses it", async () => {
  const { screen, a1 } = await mounted({ t: "View", c: [bar("bar:A", 0, [tab("tab:a1", 0)])] });
  hold(a1, [60, 75], [200, 75]);
  release(200, 75);
  a1.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await settled(1);
  expect(heard()).toEqual([["press:tab:a1", plain]]);
  expect(ghost()).toBeUndefined();
  screen.unmount();
});

it("leaves drag, drop and resize inert when the shell gives no drag, and presses", async () => {
  const { screen } = await recording(layout());
  const a1 = await button(screen.container, "tab:a1");
  hold(a1, [60, 75], [450, 200]);
  release(450, 200);
  hold(splitter(screen.container, 600, 100), [650, 200]);
  release(650, 200);
  a1.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await settled(1);
  expect(heard()).toEqual([["press:tab:a1", plain]]);
  expect(forcedCursor()).not.toContain("resize");
  screen.unmount();
});

const hover = (element: HTMLElement, entering: boolean) =>
  element.dispatchEvent(
    new PointerEvent(entering ? "pointerover" : "pointerout", {
      bubbles: true,
      relatedTarget: document.body,
    }),
  );

it("draws a View's and a Pressable's hoverStyle while the pointer is over it, and the cursor its style names", async () => {
  const { screen } = await recording({
    t: "View",
    p: { style: { cursor: "grab" } },
    c: [
      {
        t: "View",
        p: {
          style: { backgroundColor: "#0000ff", cursor: "pointer" },
          hoverStyle: { backgroundColor: "#00ff00" },
        },
        c: ["row"],
      },
      {
        t: "Pressable",
        p: {
          onPress: { event: "hit" },
          label: "hit",
          style: { backgroundColor: "#0000ff" },
          hoverStyle: { backgroundColor: "#00ff00", cursor: "pointer" },
        },
      },
    ],
  });
  const hit = await button(screen.container, "hit");
  const row = [...screen.container.querySelectorAll<HTMLElement>("div")].find(
    (each) => each.style.cursor === "pointer" && each.textContent === "row",
  );
  if (row === undefined) throw new Error("no row");
  expect(row.parentElement?.style.cursor).toBe("grab");
  for (const element of [row, hit]) {
    expect(element.style.backgroundColor).toBe(rgba("#0000ff"));
    hover(element, true);
    await vi.waitFor(() => expect(element.style.backgroundColor).toBe(rgba("#00ff00")));
    hover(element, false);
    await vi.waitFor(() => expect(element.style.backgroundColor).toBe(rgba("#0000ff")));
  }
  hover(hit, true);
  await vi.waitFor(() => expect(hit.style.cursor).toBe("pointer"));
  screen.unmount();
});

it("on iOS, draws no cursor and no hoverStyle", async () => {
  const os = Platform.OS;
  Reflect.set(Platform, "OS", "ios");
  const row = (text: string) => ({
    t: "View",
    p: {
      style: { backgroundColor: "#0000ff", cursor: "pointer" },
      hoverStyle: { backgroundColor: "#00ff00" },
    },
    c: [text],
  });
  try {
    const { screen, redraw } = await recording(row("row"));
    const drawn = await vi.waitFor(() => {
      const found = [...screen.container.querySelectorAll<HTMLElement>("div")].find(
        (each) => each.style.backgroundColor === rgba("#0000ff"),
      );
      if (found === undefined) throw new Error("no row");
      return found;
    });
    hover(drawn, true);
    // The redraw commits after any state the hover set, so its text shows the hover was handled.
    redraw(row("row again"));
    await vi.waitFor(() => expect(drawn.textContent).toBe("row again"));
    expect([drawn.style.cursor, drawn.style.backgroundColor]).toEqual(["", rgba("#0000ff")]);
    screen.unmount();
  } finally {
    Reflect.set(Platform, "OS", os);
  }
});

it("tells the innermost target that takes the kind, the index along y of a list on y, and nothing outside the scroll view around a target", async () => {
  const cell = (top: number) => ({ t: "View", p: { style: box(0, top, 100, 30) } });
  const { screen, a1 } = await mounted({
    t: "View",
    p: { onDrag: { event: "drag" } },
    c: [
      bar("bar:A", 0, [tab("tab:a1", 0)]),
      {
        ...pane("pane:B", 300),
        c: [
          {
            t: "View",
            p: {
              drop: { id: "inner", accepts: ["tab"], mode: "plain" },
              style: box(100, 50, 100, 100),
            },
          },
        ],
      },
      {
        t: "View",
        p: {
          drop: { id: "column", accepts: ["tab"], mode: "list", axis: "y" },
          style: box(700, 100, 100, 90),
        },
        c: [cell(0), cell(30), cell(60)],
      },
      {
        t: "ScrollView",
        p: { horizontal: true, style: box(300, 0, 100, 30) },
        c: [
          {
            t: "View",
            p: {
              drop: { id: "wide", accepts: ["tab"], mode: "plain" },
              style: { width: 300, height: 30 },
            },
          },
        ],
      },
    ],
  });
  hold(a1, [60, 75], [450, 200], [330, 200], [750, 140], [750, 180], [350, 15], [450, 15]);
  release(450, 15);
  await settled(9);
  expect(heard().slice(2)).toEqual([
    over("inner"),
    over("pane:B", { zone: "left" }),
    over("column", { index: 1 }),
    over("column", { index: 3 }),
    over("wide"),
    over(null),
    ["drag", { type: "cancel", drag: "tab:a1" }],
  ]);
  screen.unmount();
});

it("forces the resize cursor from the press on a splitter, and drops it when the press ends or Escape cancels it without a drag", async () => {
  const { screen } = await mounted();
  const element = splitter(screen.container, 600, 100);
  hold(element);
  expect(forcedCursor()).toContain("cursor: col-resize !important");
  release(603, 200);
  expect(forcedCursor()).not.toContain("resize");
  hold(element);
  escape();
  expect(forcedCursor()).not.toContain("resize");
  release(603, 200);
  await Promise.resolve();
  expect(heard()).toEqual([]);
  screen.unmount();
});

it("lets another Device press 300 ms after a Device goes away in the middle of a drag", async () => {
  const { screen, device, show, root } = await recorders(drag);
  const other = device("other", {
    t: "Pressable",
    p: { onPress: { event: "press" }, label: "other" },
    c: ["other"],
  });
  show(root, device("dragged", layout()), other);
  const a1 = await button(screen.container, "tab:a1");
  const press = await button(screen.container, "other");
  timed();
  hold(a1, [60, 75], [400, 200]);
  await vi.waitFor(() => expect(ghost()).toBeDefined());
  show(root, other);
  await vi.waitFor(() =>
    expect(screen.container.querySelector('[aria-label="tab:a1"]')).toBeNull(),
  );
  waited(300);
  click(press);
  await vi.waitFor(() => expect(heard().at(-1)).toEqual(["other press", plain]));
  expect(ghost()).toBeUndefined();
  screen.unmount();
});

it("gives a Device inside another none of the outer Device's onDrag", async () => {
  const { daemon, screen, device, show, root } = await recorders(drag);
  const inner = "acme/app/inner";
  show(
    root,
    device("outer", {
      t: "View",
      p: { onDrag: { event: "drag" } },
      c: [{ t: "Subscribe", p: { action: inner, input: {} } }],
    }),
  );
  await vi.waitFor(() => expect(daemon.open(inner)).toHaveLength(1));
  show(inner, device("inner", { t: "View", c: [bar("bar:A", 0, [tab("tab:a1", 0)])] }));
  const a1 = await button(screen.container, "tab:a1");
  hold(a1, [60, 75], [200, 75]);
  release(200, 75);
  click(a1);
  await settled(1);
  expect(heard()).toEqual([["inner press:tab:a1", plain]]);
  screen.unmount();
});

it("drops the forced resize cursor when its Device goes away while the splitter is pressed", async () => {
  const { screen } = await mounted();
  hold(splitter(screen.container, 600, 100));
  expect(forcedCursor()).toContain("cursor: col-resize !important");
  screen.unmount();
  expect(forcedCursor()).not.toContain("resize");
});

it("neither forces a cursor nor drags for a pointer that is not the primary one", async () => {
  const { screen } = await mounted();
  const element = splitter(screen.container, 600, 100);
  pointer("pointerdown", 603, 200, element, 2);
  pointer("pointermove", 650, 200, document, 2);
  expect(forcedCursor()).not.toContain("resize");
  pointer("pointerup", 650, 200, document, 2);
  click(element);
  pointer("pointerdown", 603, 200, element);
  release(603, 200);
  const a1 = await button(screen.container, "tab:a1");
  click(a1);
  await settled(1);
  expect(heard()).toEqual([["press:tab:a1", plain]]);
  screen.unmount();
});

it("keeps a drag going while another pointer presses, moves and lets go, and drops where its own pointer lets go", async () => {
  const { screen, a1 } = await mounted();
  hold(a1, [60, 75], [450, 200]);
  await settled(3);
  pointer("pointerdown", 650, 400, document, 2);
  pointer("pointermove", 660, 400, document, 2);
  pointer("pointerup", 660, 400, document, 2);
  pointer("pointermove", 570, 200);
  release(570, 200);
  await settled(5);
  expect(heard().slice(2)).toEqual([
    over("pane:B", { zone: "center" }),
    over("pane:B", { zone: "right" }),
    ["drag", { type: "drop", drag: "tab:a1", drop: "pane:B", zone: "right" }],
  ]);
  screen.unmount();
});

it("drags nothing from a disabled Pressable", async () => {
  const disabled = tab("tab:a1", 0);
  const { screen, a1 } = await mounted(
    layout({ barA: [{ ...disabled, p: { ...disabled.p, disabled: true } }] }),
  );
  hold(a1, [60, 75], [450, 200]);
  release(450, 200);
  click(await button(screen.container, "S1"));
  await settled(1);
  expect(heard()).toEqual([["press:S1", plain]]);
  expect(ghost()).toBeUndefined();
  screen.unmount();
});

it("draws no hoverStyle for a pointer that left while the View had none", async () => {
  const row = (text: string, hovers: boolean) => ({
    t: "View",
    p: {
      style: { backgroundColor: "#0000ff" },
      ...(hovers ? { hoverStyle: { backgroundColor: "#00ff00" } } : {}),
    },
    c: [text],
  });
  const { screen, redraw } = await recording(row("row", true));
  const drawn = await vi.waitFor(() => {
    const found = [...screen.container.querySelectorAll<HTMLElement>("div")].find(
      (each) => each.textContent === "row" && each.style.backgroundColor !== "",
    );
    if (found === undefined) throw new Error("no row");
    return found;
  });
  hover(drawn, true);
  await vi.waitFor(() => expect(drawn.style.backgroundColor).toBe(rgba("#00ff00")));
  redraw(row("row plain", false));
  await vi.waitFor(() => expect(drawn.textContent).toBe("row plain"));
  hover(drawn, false);
  redraw(row("row again", true));
  await vi.waitFor(() => expect(drawn.textContent).toBe("row again"));
  expect(drawn.style.backgroundColor).toBe(rgba("#0000ff"));
  screen.unmount();
});
