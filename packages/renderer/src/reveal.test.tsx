// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import type * as Schema from "effect/Schema";
import { type fakeDaemon, snapshot } from "../test/daemon.tsx";
import { arrange, arrangeDeep, handlerOf, layOut, move, textOf } from "../test/layout.ts";
import { forgetHeard, recorders, recording } from "../test/recording.tsx";

afterEach(() => {
  forgetHeard();
  vi.useRealTimers();
});

// react-native-web measures on a timer, which a test that checks nothing scrolled runs by hand.
const timed = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

it("scrolls a ScrollView the least that shows the child its reveal names whole, whenever reveal or the layout changes", async () => {
  // Any node that draws one element can be the child reveal names.
  const kinds = [
    (label: string) => ({ t: "Pressable", p: { onPress: { event: label }, label } }),
    (label: string) => ({ t: "View", c: [label] }),
    (label: string) => ({ t: "Text", c: [label] }),
    (label: string) => ({ t: "Theme", p: {}, c: [label] }),
    (label: string) => ({ t: "TextInput", p: { value: label, onChangeText: { event: label } } }),
    (label: string) => ({ t: "Switch", p: { value: false, onChange: { event: label } } }),
    () => ({ t: "ActivityIndicator" }),
    (label: string) => ({ t: "ScrollView", c: [label] }),
  ];
  const strip = (reveal: string) => ({
    t: "View",
    c: [
      {
        t: "ScrollView",
        p: { horizontal: true, reveal },
        c: Array.from({ length: 30 }, (_, at) => ({
          ...kinds[at % kinds.length]?.(`t${at}`),
          k: `t${at}`,
        })),
      },
      `reveal ${reveal}`,
    ],
  });
  const { screen, redraw } = await recording(strip("t5"));
  const content = await vi.waitFor(() => {
    const first = screen.container.querySelector('[aria-label="t0"]')?.parentElement;
    if (first == null || first.children.length !== 30) throw new Error("the strip is not drawn");
    return first;
  });
  const tabs = [...content.children];
  const scroller = content.parentElement;
  if (scroller == null) throw new Error("no scroll container");
  const scrolled = () => scroller.scrollLeft;
  tabs.forEach((tab, at) => layOut(tab, { x: at * 100, width: 100 }));
  expect(scrolled()).toBe(0);
  layOut(scroller, { x: 0, width: 400 });
  await vi.waitFor(() => expect(scrolled()).toBe(200));
  redraw(strip("t3"));
  await vi.waitFor(() => expect(screen.text()).toContain("reveal t3"));
  expect(scrolled()).toBe(200);
  redraw(strip("t1"));
  await vi.waitFor(() => expect(scrolled()).toBe(100));
  redraw(strip("t29"));
  await vi.waitFor(() => expect(scrolled()).toBe(2600));
  redraw(strip("t0"));
  await vi.waitFor(() => expect(scrolled()).toBe(0));
  redraw(strip("t29"));
  await vi.waitFor(() => expect(scrolled()).toBe(2600));
  layOut(tabs[29] ?? scroller, { x: 2950, width: 100 });
  await vi.waitFor(() => expect(scrolled()).toBe(2650));
  layOut(scroller, { x: 0, width: 50 });
  expect(scrolled()).toBe(2950);
  screen.unmount();
});

const tabs = Array.from({ length: 30 }, (_, at) => `t${at}`);
const tabStrip = (reveal: string, ks: ReadonlyArray<string>) => ({
  t: "View",
  c: [
    {
      t: "ScrollView",
      p: { horizontal: true, reveal },
      c: ks.map((k) => ({ t: "View", k, c: [k] })),
    },
    ks.join(" "),
  ],
});

it("keeps the revealed child in view when siblings before it are inserted, grow or reorder, and forgets children that are gone", async () => {
  const { screen, redraw } = await recording(tabStrip("t5", tabs));
  const content = (await textOf(screen.container, "t0")).parentElement?.parentElement;
  const scroller = content?.parentElement;
  if (content == null || scroller == null) throw new Error("the row is not drawn");
  const shows = async (ks: ReadonlyArray<string>) =>
    vi.waitFor(() => expect(screen.text()).toContain(ks.join(" ")));
  const widths = new Map<string, number>();
  const row = arrange(content, (child) => widths.get(child.textContent) ?? 100);
  layOut(scroller, { x: 0, width: 400 });
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(200));

  const inserted = ["n0", "n1", "n2", ...tabs];
  redraw(tabStrip("t5", inserted));
  await shows(inserted);
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(500));

  widths.set("n0", 500);
  row.lay();
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(900));

  const reordered = ["t5", ...inserted.filter((k) => k !== "t5")];
  redraw(tabStrip("t5", reordered));
  await shows(reordered);
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0));

  redraw(tabStrip("t20", reordered));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(2400));
  scroller.scrollLeft = 0;
  scroller.dispatchEvent(new Event("scroll"));
  const removed = reordered.filter((k) => k !== "t20");
  redraw(tabStrip("t20", removed));
  await shows(removed);
  layOut(scroller, { x: 0, width: 300 });
  expect(scroller.scrollLeft).toBe(0);
  row.stop();
  screen.unmount();
});

it("keeps the revealed child in view when a sibling before it grows as much as one after it shrinks", async () => {
  // t4 and t6 carry no k: a sibling's layout counts whether or not reveal can name it.
  const strip = (reveal: string) => ({
    t: "View",
    c: [
      {
        t: "ScrollView",
        p: { horizontal: true, reveal },
        c: tabs.map((k) =>
          k === "t4" || k === "t6" ? { t: "View", c: [k] } : { t: "View", k, c: [k] },
        ),
      },
    ],
  });
  const { screen, redraw } = await recording(strip("t5"));
  const content = (await textOf(screen.container, "t0")).parentElement?.parentElement;
  const scroller = content?.parentElement;
  if (content == null || scroller == null) throw new Error("the row is not drawn");
  const widths = new Map<string, number>();
  const row = arrange(content, (child) => widths.get(child.textContent) ?? 100);
  layOut(scroller, { x: 0, width: 400 });
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(200));
  // react-native-web measures on a timer; each reveal waits out the measurements queued before it.
  redraw(strip("t0"));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0));
  redraw(strip("t5"));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(200));
  widths.set("t4", 200);
  widths.set("t6", 0);
  row.lay();
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(300));
  row.stop();
  screen.unmount();
});

it("keeps the revealed child in view when a row of a view before it grows as much as a row of one after it shrinks", async () => {
  const before = { action: "acme/fix/before", input: {} };
  const after = { action: "acme/fix/after", input: {} };
  const strip = (reveal: string) => ({
    t: "View",
    c: [
      {
        t: "ScrollView",
        p: { horizontal: true, reveal },
        c: tabs.map((k) =>
          k === "t4"
            ? { t: "Subscribe", p: before }
            : k === "t6"
              ? { t: "Subscribe", p: after }
              : { t: "View", k, c: [k] },
        ),
      },
    ],
  });
  const { daemon, screen, redraw } = await recording(strip("t5"));
  await vi.waitFor(() => expect(daemon.open(after.action)).toHaveLength(1));
  daemon.send(before.action, snapshot("a0", "a1"));
  daemon.send(after.action, snapshot("b0", "b1"));
  const content = (await textOf(screen.container, "t0")).parentElement?.parentElement;
  const scroller = content?.parentElement;
  if (content == null || scroller == null) throw new Error("the row is not drawn");
  await vi.waitFor(() => expect(content.children).toHaveLength(32));
  const widths = new Map<string, number>();
  const row = arrange(content, (child) => widths.get(child.textContent) ?? 100);
  layOut(scroller, { x: 0, width: 400 });
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(300));
  redraw(strip("t0"));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0));
  redraw(strip("t5"));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(300));
  widths.set("a0", 200);
  widths.set("b0", 0);
  row.lay();
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(400));
  row.stop();
  screen.unmount();
});

it("keeps the revealed child in view when a view before it drops a row", async () => {
  const before = { action: "acme/fix/before", input: {} };
  const { daemon, screen } = await recording({
    t: "View",
    c: [
      {
        t: "ScrollView",
        p: { horizontal: true, reveal: "t5" },
        c: tabs.map((k) => (k === "t4" ? { t: "Subscribe", p: before } : { t: "View", k, c: [k] })),
      },
    ],
  });
  await vi.waitFor(() => expect(daemon.open(before.action)).toHaveLength(1));
  daemon.send(before.action, snapshot("a0", "a1"));
  const content = (await textOf(screen.container, "t0")).parentElement?.parentElement;
  const scroller = content?.parentElement;
  if (content == null || scroller == null) throw new Error("the row is not drawn");
  await vi.waitFor(() => expect(content.children).toHaveLength(31));
  const row = arrange(content);
  layOut(scroller, { x: 0, width: 400 });
  // t5 spans 600 to 700.
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(300));
  scroller.scrollLeft = 600;
  scroller.dispatchEvent(new Event("scroll"));
  // Only the content changes size: every child left keeps its own.
  daemon.send(before.action, { _tag: "Drop", key: "row1" });
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(500));
  row.stop();
  screen.unmount();
});

it("keeps the revealed child in view when a sibling before it that draws no box of its own grows", async () => {
  const strip = (reveal: string) => ({
    t: "View",
    c: [
      {
        t: "ScrollView",
        p: { horizontal: true, reveal },
        c: tabs.map((k) =>
          k === "t4"
            ? { t: "Keys", k, p: { bindings: [] }, c: [{ t: "View", c: [k] }] }
            : { t: "View", k, c: [k] },
        ),
      },
    ],
  });
  const { screen, redraw } = await recording(strip("t5"));
  const content = (await textOf(screen.container, "t0")).parentElement?.parentElement;
  const scroller = content?.parentElement;
  if (content == null || scroller == null) throw new Error("the row is not drawn");
  const widths = new Map<string, number>();
  const row = arrange(content, (child) => widths.get(child.textContent) ?? 100);
  layOut(scroller, { x: 0, width: 400 });
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(200));
  redraw(strip("t0"));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0));
  redraw(strip("t5"));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(200));
  widths.set("t4", 200);
  row.lay();
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(300));
  row.stop();
  screen.unmount();
});

const pixel =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

type Daemon = ReturnType<typeof fakeDaemon>;
const row = { action: "acme/fix/row", input: {} };
const serving = (serve: (daemon: Daemon) => void) => async (daemon: Daemon) => {
  await vi.waitFor(() => expect(daemon.open(row.action)).toHaveLength(1));
  serve(daemon);
};

interface Revealed {
  readonly name: string;
  readonly target: Readonly<Record<string, Schema.Json>>;
  readonly serve?: (daemon: Daemon) => Promise<void>;
}

it.each<Revealed>([
  {
    name: "an Image",
    target: { t: "Image", p: { src: { uri: pixel }, alt: "target", width: 100, height: 20 } },
  },
  {
    name: "an Image that cannot load",
    target: { t: "Image", p: { src: { uri: "https://example.com/a.png" }, alt: "target" } },
  },
  { name: "an Svg", target: { t: "Svg", p: { xml: "<svg/>", width: 100, height: 20 } } },
  {
    name: "a Subscribe of a view of one row",
    target: { t: "Subscribe", p: row },
    serve: serving((daemon) => daemon.send(row.action, snapshot({ t: "View", c: ["row"] }))),
  },
  {
    name: "a Subscribe of one row of text",
    target: { t: "Subscribe", p: row },
    serve: serving((daemon) => daemon.send(row.action, snapshot("row"))),
  },
  {
    name: "a Subscribe of one row it cannot draw",
    target: { t: "Subscribe", p: row },
    serve: serving((daemon) => daemon.send(row.action, snapshot({ t: "Hologram" }))),
  },
  {
    name: "a Subscribe whose view failed",
    target: { t: "Subscribe", p: row },
    serve: serving((daemon) => daemon.end(row.action, "it broke")),
  },
])("reveals $name", async ({ target, serve }) => {
  const children = tabs.map((k, at) => (at === 20 ? { ...target, k } : { t: "View", k, c: [k] }));
  const { daemon, screen } = await recording({
    t: "View",
    c: [{ t: "ScrollView", p: { horizontal: true, reveal: "t20" }, c: children }],
  });
  await serve?.(daemon);
  const content = (await textOf(screen.container, "t0")).parentElement?.parentElement;
  const scroller = content?.parentElement;
  if (content == null || scroller == null) throw new Error("the row is not drawn");
  await vi.waitFor(() => expect(content.children).toHaveLength(30));
  arrange(content).stop();
  layOut(scroller, { x: 0, width: 400 });
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(1700));
  screen.unmount();
});

const boxless = (reveal: string, target: Readonly<Record<string, Schema.Json>>) => ({
  t: "View",
  c: [
    {
      t: "ScrollView",
      p: { horizontal: true, reveal },
      c: tabs.map((k, at) => (at === 20 ? { ...target, k } : { t: "View", k, c: [k] })),
    },
    `reveal ${reveal}`,
  ],
});

interface Boxless {
  readonly name: string;
  readonly before: Readonly<Record<string, Schema.Json>>;
  readonly after: Readonly<Record<string, Schema.Json>>;
  readonly lose: (daemon: Daemon) => void;
}

it.each<Boxless>([
  {
    name: "a Subscribe whose view grew a second row",
    before: { t: "Subscribe", p: row },
    after: { t: "Subscribe", p: row },
    lose: (daemon) =>
      daemon.send(row.action, {
        _tag: "Put",
        row: { key: "row1", order: "1", node: { t: "View", c: ["lost"] } },
      }),
  },
  {
    name: "a View that became Keys",
    before: { t: "View", c: ["first"] },
    after: {
      t: "Keys",
      p: { bindings: [{ keys: "$mod+KeyK", event: "palette" }] },
      c: [{ t: "View", c: ["lost"] }],
    },
    lose: () => {},
  },
])("reveals nothing for a child that no longer draws one box: $name", async (each) => {
  const { daemon, screen, redraw } = await recording(boxless("t20", each.before));
  if (each.before.t === "Subscribe")
    await serving((served) => served.send(row.action, snapshot({ t: "View", c: ["first"] })))(
      daemon,
    );
  const content = (await textOf(screen.container, "t0")).parentElement?.parentElement;
  const scroller = content?.parentElement;
  if (content == null || scroller == null) throw new Error("the row is not drawn");
  await textOf(screen.container, "first");
  // React Native puts the element on the event's own target, not on nativeEvent.
  [...content.children].forEach((child, at) => {
    move(child, { x: at * 100, width: 100 });
    handlerOf(child)?.({
      nativeEvent: { layout: { x: at * 100, y: 0, width: 100, height: 20 } },
      target: child,
    });
  });
  layOut(scroller, { x: 0, width: 400 });
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(1700));
  redraw(boxless("t0", each.before));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0));
  each.lose(daemon);
  redraw(boxless("t0", each.after));
  await textOf(screen.container, "lost");
  redraw(boxless("t20", each.after));
  await vi.waitFor(() => expect(screen.text()).toContain("reveal t20"));
  layOut(scroller, { x: 0, width: 300 });
  expect(scroller.scrollLeft).toBe(0);
  screen.unmount();
});

it("drops a measurement that finishes after its child stopped drawing one box", async () => {
  const { daemon, screen } = await recording(boxless("t20", { t: "Subscribe", p: row }));
  await serving((served) => served.send(row.action, snapshot({ t: "View", c: ["first"] })))(daemon);
  const content = (await textOf(screen.container, "t0")).parentElement?.parentElement;
  const scroller = content?.parentElement;
  const t20 = (await textOf(screen.container, "first")).parentElement;
  if (content == null || scroller == null || t20 == null) throw new Error("the row is not drawn");
  // Holds each measurement of t20 until the test finishes it, as react-native-web's timer would.
  const pending: Array<() => void> = [];
  const finish = () => pending.splice(0).forEach((measured) => measured());
  Reflect.set(t20, "measureLayout", (_: unknown, measured: (...box: number[]) => void) => {
    pending.push(() => measured(2000, 0, 100, 20));
  });
  arrange(content).stop();
  layOut(scroller, { x: 0, width: 400 });
  finish();
  expect(scroller.scrollLeft).toBe(1700);
  scroller.scrollLeft = 0;
  scroller.dispatchEvent(new Event("scroll"));
  const t3 = content.children[3];
  if (t3 === undefined) throw new Error("no t3");
  layOut(t3, { x: 300, width: 100 });
  expect(pending).toHaveLength(1);
  daemon.send(row.action, {
    _tag: "Put",
    row: { key: "row1", order: "1", node: { t: "View", c: ["second"] } },
  });
  await textOf(screen.container, "second");
  finish();
  expect(scroller.scrollLeft).toBe(0);
  screen.unmount();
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
