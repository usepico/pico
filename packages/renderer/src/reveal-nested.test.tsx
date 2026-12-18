// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import type * as Schema from "effect/Schema";
import { drag } from "@usepico/renderer/drag";
import { snapshot } from "../test/daemon.tsx";
import { escape, ghost, hold } from "../test/dragging.tsx";
import { arrangeDeep, handlerOf, textOf, timed } from "../test/layout.ts";
import { button, forgetHeard, recorders, recording } from "../test/recording.tsx";

afterEach(() => {
  forgetHeard();
  vi.useRealTimers();
});

const chips = Array.from({ length: 20 }, (_, at) => `c${at}`);
const chip = (k: string) => ({ t: "View", k, c: [k] });
const nest = (depth: number, c: ReadonlyArray<Schema.Json>): Schema.Json =>
  depth === 0 ? { t: "View", c } : nest(depth - 1, [{ t: "View", c }]);
const nested = (
  reveal: string,
  { horizontal = true, depth = 0, ks = chips } = {},
): Readonly<Record<string, Schema.Json>> => ({
  t: "View",
  c: [
    { t: "ScrollView", p: { horizontal, reveal }, c: [nest(depth, ks.map(chip))] },
    `reveal ${reveal} ${ks.join(" ")}`,
  ],
});
const up = (element: Element | null, levels: number): Element | null =>
  levels === 0 || element === null ? element : up(element.parentElement, levels - 1);

// The ScrollView around chip c0 whose content holds c0 levels Views down.
const scrollerOf = async (container: HTMLElement, levels: number) => {
  const scroller = up(await textOf(container, "c0"), levels + 3);
  if (scroller === null) throw new Error("the ScrollView is not drawn");
  return scroller;
};

interface Nested {
  readonly name: string;
  readonly horizontal: boolean;
  readonly depth: number;
}

it.each<Nested>([
  { name: "one View down", horizontal: true, depth: 0 },
  { name: "two Views down", horizontal: true, depth: 1 },
  { name: "one View down in a vertical ScrollView", horizontal: false, depth: 0 },
])(
  "scrolls a ScrollView the least that shows a keyed node $name whole",
  async ({ horizontal, depth }) => {
    const { screen, redraw } = await recording(nested("c12", { horizontal, depth }));
    const scroller = await scrollerOf(screen.container, depth + 1);
    const scrolled = () => (horizontal ? scroller.scrollLeft : scroller.scrollTop);
    arrangeDeep(scroller, horizontal, (element) => (element === scroller ? 300 : undefined));
    // c12 spans 960 to 1040.
    await vi.waitFor(() => expect(scrolled()).toBe(740));
    redraw(nested("c1", { horizontal, depth }));
    await vi.waitFor(() => expect(scrolled()).toBe(80));
    screen.unmount();
  },
);

it("keeps a keyed node inside the content in view when siblings around it change size or reorder", async () => {
  const { screen, redraw } = await recording(nested("c12", { depth: 1 }));
  const scroller = await scrollerOf(screen.container, 2);
  const widths = new Map<string, number>();
  const row = arrangeDeep(scroller, true, (element) =>
    element === scroller
      ? 300
      : element.children.length === 0
        ? widths.get(element.textContent)
        : undefined,
  );
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(740));
  // c3 grows as much as c15 shrinks, so nothing around the chips changes size.
  widths.set("c3", 160);
  widths.set("c15", 0);
  row.lay();
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(820));
  const reordered = ["c12", ...chips.filter((k) => k !== "c12")];
  redraw(nested("c12", { depth: 1, ks: reordered }));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0));
  row.stop();
  screen.unmount();
});

it("keeps a keyed row of a view inside the content in view when the rows reorder", async () => {
  const strip = { action: "acme/fix/chips", input: {} };
  const { daemon, screen } = await recording({
    t: "View",
    c: [
      {
        t: "ScrollView",
        p: { horizontal: true, reveal: "c12" },
        c: [nest(0, [{ t: "Subscribe", p: strip }])],
      },
    ],
  });
  await vi.waitFor(() => expect(daemon.open(strip.action)).toHaveLength(1));
  const rowOf = (k: string, order: string) => ({ key: k, order, node: chip(k) });
  daemon.send(strip.action, {
    _tag: "Snapshot",
    rows: chips.map((k, at) => rowOf(k, String(at).padStart(2, "0"))),
  });
  const scroller = await scrollerOf(screen.container, 1);
  const row = arrangeDeep(scroller, true, (element) => (element === scroller ? 300 : undefined));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(740));
  daemon.send(strip.action, { _tag: "Put", row: rowOf("c12", "-1") });
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0));
  row.stop();
  screen.unmount();
});

it("keeps a keyed row of a view inside the content in view when rows without a node key swap around it", async () => {
  const strip = { action: "acme/fix/chips", input: {} };
  const { daemon, screen } = await recording({
    t: "View",
    c: [
      {
        t: "ScrollView",
        p: { horizontal: true, reveal: "c12" },
        c: [nest(0, [{ t: "Subscribe", p: strip }])],
      },
    ],
  });
  await vi.waitFor(() => expect(daemon.open(strip.action)).toHaveLength(1));
  const rows = (wide: string, narrow: string) => ({
    _tag: "Snapshot",
    rows: [
      ...chips.slice(0, 12).map((k, at) => ({ key: k, order: `${at + 10}`, node: chip(k) })),
      { key: "c12", order: "31", node: chip("c12") },
      { key: "wide", order: wide, node: { t: "View", c: ["wide"] } },
      { key: "narrow", order: narrow, node: { t: "View", c: ["narrow"] } },
    ],
  });
  daemon.send(strip.action, rows("30", "32"));
  const scroller = await scrollerOf(screen.container, 1);
  const row = arrangeDeep(scroller, true, (element) =>
    element === scroller ? 300 : element.textContent === "wide" ? 400 : undefined,
  );
  // c12 spans 1360 to 1440 after c0 to c11 and the wide row.
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(1140));
  daemon.send(strip.action, rows("32", "30"));
  // c12 spans 1040 to 1120 after c0 to c11 and the narrow row, and no element changed size.
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(1040));
  row.stop();
  screen.unmount();
});

it("reveals a row of a view inside the content that takes a new node key while its row stays", async () => {
  const strip = { action: "acme/fix/chips", input: {} };
  const { daemon, screen } = await recording({
    t: "View",
    c: [
      {
        t: "ScrollView",
        p: { horizontal: true, reveal: "z" },
        c: [nest(0, [{ t: "Subscribe", p: strip }])],
      },
    ],
  });
  await vi.waitFor(() => expect(daemon.open(strip.action)).toHaveLength(1));
  const rowOf = (key: string, at: number, k = key) => ({
    key,
    order: String(at).padStart(2, "0"),
    node: chip(k),
  });
  daemon.send(strip.action, { _tag: "Snapshot", rows: chips.map((k, at) => rowOf(k, at)) });
  const scroller = await scrollerOf(screen.container, 1);
  const row = arrangeDeep(scroller, true, (element) => (element === scroller ? 300 : undefined));
  await textOf(screen.container, "c19");
  // Row c12 now draws z, which spans 960 to 1040 as c12 did, so no element changes size.
  daemon.send(strip.action, { _tag: "Put", row: rowOf("c12", 12, "z") });
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(740));
  row.stop();
  screen.unmount();
});

it("keeps a keyed node a Device draws inside the content in view when the Device's tree reorders", async () => {
  const { daemon, screen, device, root } = await recorders();
  const strip = (ks: ReadonlyArray<string>) => ({
    t: "ScrollView",
    p: { horizontal: true, reveal: "c12" },
    c: [device("chips", nest(0, ks.map(chip)))],
  });
  daemon.send(root, snapshot(strip(chips)));
  const scroller = await scrollerOf(screen.container, 2);
  const row = arrangeDeep(scroller, true, (element) => (element === scroller ? 300 : undefined));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(740));
  const reordered = ["c12", ...chips.filter((k) => k !== "c12")];
  daemon.send(root, { _tag: "Put", row: { key: "row0", order: "0", node: strip(reordered) } });
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0));
  row.stop();
  screen.unmount();
});

it("keeps revealing a keyed node a Device draws inside the content after a drag whose ghost has its key", async () => {
  const { daemon, screen, device, root } = await recorders(drag);
  const grip = {
    t: "Pressable",
    k: "x",
    p: {
      onPress: { event: "press:x" },
      label: "x",
      drag: { id: "x", kind: "chip", ghost: { t: "View", k: "x", c: ["ghost x"] } },
    },
    c: ["x"],
  };
  const chipsAndGrip = {
    t: "View",
    p: { onDrag: { event: "drag" } },
    c: [...chips.slice(0, 12).map(chip), grip],
  };
  daemon.send(
    root,
    snapshot({
      t: "ScrollView",
      p: { horizontal: true, reveal: "x" },
      c: [device("chips", chipsAndGrip)],
    }),
  );
  const scroller = await scrollerOf(screen.container, 2);
  let viewport = 300;
  const row = arrangeDeep(scroller, true, (element) =>
    element === scroller ? viewport : undefined,
  );
  // x spans 960 to 1040.
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(740));
  await hold(await button(screen.container, "x"), [20, 0], [40, 0]);
  expect(ghost()?.textContent).toBe("ghost x");
  await escape();
  expect(ghost()).toBeUndefined();
  viewport = 200;
  row.lay();
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(840));
  row.stop();
  screen.unmount();
});

it("forgets a keyed node inside the content once it unmounts, and reveals nothing for a key no node has", async () => {
  const { screen, redraw } = await recording(nested("c12", { depth: 1 }));
  const scroller = await scrollerOf(screen.container, 2);
  let viewport = 300;
  const row = arrangeDeep(scroller, true, (element) =>
    element === scroller ? viewport : undefined,
  );
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(740));
  scroller.scrollLeft = 0;
  scroller.dispatchEvent(new Event("scroll"));
  const c12 = (await textOf(screen.container, "c12")).parentElement;
  if (c12 == null) throw new Error("no c12");
  // Holds c12's next measurement until after it unmounts, as react-native-web's timer could.
  const pending: Array<() => void> = [];
  Reflect.set(c12, "measureLayout", (_: unknown, measured: (...box: number[]) => void) => {
    pending.push(() => measured(960, 0, 80, 20));
  });
  handlerOf(c12)?.({
    nativeEvent: { layout: { x: 960, y: 0, width: 80, height: 20 }, target: c12 },
  });
  expect(pending).toHaveLength(1);
  timed();
  const gone = chips.filter((k) => k !== "c12");
  redraw(nested("c12", { depth: 1, ks: gone }));
  await vi.waitFor(() => expect(screen.text()).toContain(`reveal c12 ${gone.join(" ")}`));
  pending.splice(0).forEach((measured) => measured());
  viewport = 250;
  row.lay();
  vi.runOnlyPendingTimers();
  expect(scroller.scrollLeft).toBe(0);
  redraw(nested("nowhere", { depth: 1, ks: gone }));
  await vi.waitFor(() => expect(screen.text()).toContain("reveal nowhere"));
  vi.runOnlyPendingTimers();
  expect(scroller.scrollLeft).toBe(0);
  row.stop();
  screen.unmount();
});

it("leaves a key inside a nested ScrollView to that ScrollView", async () => {
  const inner = {
    t: "ScrollView",
    p: { horizontal: true, reveal: "x" },
    c: [
      nest(
        1,
        Array.from({ length: 10 }, (_, at) => chip(at === 7 ? "x" : `y${at}`)),
      ),
    ],
  };
  const { screen } = await recording({
    t: "View",
    c: [
      {
        t: "ScrollView",
        p: { horizontal: true, reveal: "x" },
        c: [nest(1, [...chips.slice(0, 10).map(chip), inner])],
      },
    ],
  });
  const outer = await scrollerOf(screen.container, 2);
  const innerScroller = up(await textOf(screen.container, "x"), 5);
  if (innerScroller === null) throw new Error("the inner ScrollView is not drawn");
  timed();
  arrangeDeep(outer, true, (element) =>
    element === outer ? 300 : element === innerScroller ? 200 : undefined,
  ).stop();
  vi.runOnlyPendingTimers();
  // x spans 560 to 640 in the inner ScrollView, whose viewport is 200 long.
  expect(innerScroller.scrollLeft).toBe(440);
  expect(outer.scrollLeft).toBe(0);
  screen.unmount();
});

it("reveals nothing for a key on Text inside Text, which draws no box of its own on the phone", async () => {
  const { screen } = await recording({
    t: "View",
    c: [
      {
        t: "ScrollView",
        p: { horizontal: true, reveal: "x" },
        c: [
          nest(0, [
            ...chips.map(chip),
            { t: "Text", c: ["see ", { t: "Text", k: "x", c: ["x"] }] },
          ]),
        ],
      },
    ],
  });
  const scroller = await scrollerOf(screen.container, 1);
  timed();
  arrangeDeep(scroller, true, (element) => (element === scroller ? 300 : undefined)).stop();
  vi.runOnlyPendingTimers();
  expect(scroller.scrollLeft).toBe(0);
  screen.unmount();
});
