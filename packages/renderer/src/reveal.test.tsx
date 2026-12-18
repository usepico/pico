// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import type * as Schema from "effect/Schema";
import { type fakeDaemon, snapshot } from "../test/daemon.tsx";
import { forgetHeard, recording } from "../test/recording.tsx";

afterEach(forgetHeard);

interface Place {
  readonly x: number;
  readonly width: number;
}

// happy-dom lays nothing out, so the tests place each element: they set the offsets
// react-native-web measures an element by, and fire the onLayout react-native-web fires, which
// carries the element as its target.
const move = (element: Element, { x, width }: Place) => {
  const offsets = { offsetLeft: x, offsetTop: 0, offsetWidth: width, offsetHeight: 20 };
  for (const [name, value] of Object.entries(offsets))
    Object.defineProperty(element, name, { value, configurable: true });
};

const handlerOf = (element: Element): ((event: unknown) => void) | undefined => {
  const handler: unknown = Reflect.get(element, "__reactLayoutHandler");
  return typeof handler === "function" ? (event) => handler(event) : undefined;
};

const layOut = (element: Element, place: Place) => {
  move(element, place);
  const handler = handlerOf(element);
  if (handler === undefined) throw new Error("the element takes no layout");
  handler({ nativeEvent: { layout: { ...place, y: 0, height: 20 }, target: element } });
};

// Lays a row out as a browser would, now and whenever its children change, and reports it as
// react-native-web does: onLayout fires for an element that is new or changed size, never for one
// that only moved.
const sizes = new WeakMap<Element, number>();
const arrange = (content: Element, width: (child: Element) => number = () => 100) => {
  const report = (element: Element, place: Place) => {
    move(element, place);
    if (sizes.get(element) === place.width || handlerOf(element) === undefined) return;
    sizes.set(element, place.width);
    layOut(element, place);
  };
  const lay = () => {
    let x = 0;
    for (const child of content.children) {
      report(child, { x, width: width(child) });
      x += width(child);
    }
    report(content, { x: 0, width: x });
  };
  lay();
  const observer = new MutationObserver(lay);
  observer.observe(content, { childList: true });
  return { lay, stop: () => observer.disconnect() };
};

const textOf = (container: HTMLElement, text: string) =>
  vi.waitFor(() => {
    const found = [...container.querySelectorAll("*")].find(
      (element) => element.children.length === 0 && element.textContent === text,
    );
    if (found === undefined) throw new Error(`no ${text}`);
    return found;
  });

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
  expect(scrolled()).toBe(200);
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
  expect(scrolled()).toBe(2650);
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
  expect(scroller.scrollLeft).toBe(200);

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

  // React Native reports a layout with no element to measure again.
  const t20 = (await textOf(screen.container, "t20")).parentElement;
  const handler = t20 == null ? undefined : handlerOf(t20);
  handler?.({ nativeEvent: { layout: { x: 2700, y: 0, width: 100, height: 20 } } });
  const removed = reordered.filter((k) => k !== "t20");
  redraw(tabStrip("t20", removed));
  await shows(removed);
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
  expect(scroller.scrollLeft).toBe(200);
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
  expect(scroller.scrollLeft).toBe(300);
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
  expect(scroller.scrollLeft).toBe(200);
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
  expect(scroller.scrollLeft).toBe(1700);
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
  // React Native reports each layout with no element to measure again.
  [...content.children].forEach((child, at) =>
    handlerOf(child)?.({ nativeEvent: { layout: { x: at * 100, y: 0, width: 100, height: 20 } } }),
  );
  layOut(scroller, { x: 0, width: 400 });
  expect(scroller.scrollLeft).toBe(1700);
  redraw(boxless("t0", each.before));
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0));
  each.lose(daemon);
  redraw(boxless("t0", each.after));
  await textOf(screen.container, "lost");
  redraw(boxless("t20", each.after));
  await vi.waitFor(() => expect(screen.text()).toContain("reveal t20"));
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
