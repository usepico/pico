// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { Platform } from "react-native";
import type * as Schema from "effect/Schema";
import { fakeDaemon, sha256, shown, snapshot } from "../test/daemon.tsx";

const root = { action: "acme/app/root", input: {} };
const fetchAction = "acme/app/device";

// Device code that draws the tree its props give, and records each event it hears.
const recorder = `module.exports.Recorder = function (props, host) {
  const heard = [];
  globalThis.heard = heard;
  let tree = props.tree;
  host.render(tree);
  return {
    update: (next) => { tree = next.tree; host.render(tree); },
    result: () => {},
    dispatch: (event, value) => { heard.push([event, value]); },
    resize: () => {},
    dispose: () => {},
  };
};`;

const heard = (): ReadonlyArray<readonly [string, Schema.Json]> =>
  Reflect.get(globalThis, "heard") ?? [];

afterEach(() => {
  Reflect.deleteProperty(globalThis, "heard");
});

const recording = async (tree: Schema.Json, opens?: boolean) => {
  const sha = await sha256(recorder);
  const daemon = fakeDaemon({
    [fetchAction]: () => ({ _tag: "Success", output: recorder }),
  });
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  const device = (props: Schema.Json) => ({
    t: "Device",
    p: {
      module: { sha256: sha, fetch: { action: fetchAction, input: {} } },
      export: "Recorder",
      props,
      ...(opens === undefined ? {} : { opens }),
    },
  });
  daemon.send(root.action, snapshot(device({ tree })));
  await vi.waitFor(() => expect(Reflect.get(globalThis, "heard")).toBeDefined());
  const redraw = (next: Schema.Json) =>
    daemon.send(root.action, {
      _tag: "Put",
      row: { key: "row0", order: "0", node: device({ tree: next }) },
    });
  return { daemon, screen, redraw };
};

const button = async (container: HTMLElement, label: string) =>
  vi.waitFor(() => {
    const found = container.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    if (found === null) throw new Error(`no button labelled ${label}`);
    return found;
  });

const plain = { meta: false, shift: false, alt: false, ctrl: false };

it("dispatches a device press with the modifiers held: ⌘, ⇧ and ⌥ clicks, and a ⌃-click that macOS sends as a contextmenu", async () => {
  const { screen } = await recording({
    t: "Pressable",
    p: { onPress: { event: "hit" }, label: "hit" },
    c: ["hit"],
  });
  const hit = await button(screen.container, "hit");
  const click = (init: MouseEventInit) =>
    hit.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init }));
  click({});
  click({ metaKey: true });
  click({ shiftKey: true });
  click({ altKey: true });
  hit.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, ctrlKey: true, button: 0 }),
  );
  hit.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 }));
  hit.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, ctrlKey: true, button: 2 }));
  click({ shiftKey: true, metaKey: true });
  await vi.waitFor(() => expect(heard()).toHaveLength(6));
  expect(heard()).toEqual([
    ["hit", plain],
    ["hit", { ...plain, meta: true }],
    ["hit", { ...plain, shift: true }],
    ["hit", { ...plain, alt: true }],
    ["hit", { ...plain, ctrl: true }],
    ["hit", { ...plain, shift: true, meta: true }],
  ]);
  screen.unmount();
});

it("presses only the innermost of nested Pressables", async () => {
  const { screen } = await recording({
    t: "Pressable",
    p: { onPress: { event: "tab" }, label: "tab" },
    c: [{ t: "Pressable", p: { onPress: { event: "close" }, label: "close" } }],
  });
  const close = await button(screen.container, "close");
  close.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  close.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, ctrlKey: true, button: 0 }));
  await vi.waitFor(() => expect(heard()).toHaveLength(2));
  expect(heard().map(([event]) => event)).toEqual(["close", "close"]);
  screen.unmount();
});

it("presses a disabled Pressable for no click", async () => {
  const { screen, redraw } = await recording({
    t: "Pressable",
    p: { onPress: { event: "hit" }, label: "hit", disabled: true },
  });
  const hit = await button(screen.container, "hit");
  hit.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  hit.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, ctrlKey: true, button: 0 }));
  redraw({ t: "Pressable", p: { onPress: { event: "enabled" }, label: "hit" } });
  await vi.waitFor(() => expect(hit.getAttribute("aria-disabled")).not.toBe("true"));
  hit.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await vi.waitFor(() => expect(heard()).toEqual([["enabled", plain]]));
  screen.unmount();
});

const view = { action: "acme/fix/view", input: { n: 1 } };
const opener = {
  t: "Pressable",
  p: { onPress: { open: view }, label: "open" },
  c: ["open"],
};

it("hands a daemon tree's open to the Device above it that handles opens, with the modifiers held, without calling the daemon", async () => {
  const { daemon, screen } = await recording(
    { t: "Subscribe", p: { action: "acme/fix/list", input: {} } },
    true,
  );
  await vi.waitFor(() => expect(daemon.open("acme/fix/list")).toHaveLength(1));
  daemon.send("acme/fix/list", snapshot(opener));
  const open = await button(screen.container, "open");
  open.dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true }));
  await vi.waitFor(() =>
    expect(heard()).toEqual([["open", { call: view, modifiers: { ...plain, meta: true } }]]),
  );
  expect(daemon.calls.map((call) => call.action)).toEqual([fetchAction]);
  screen.unmount();
});

it("passes an open through a Device that does not handle opens to the one above it", async () => {
  const sha = await sha256(recorder);
  const { daemon, screen } = await recording(
    { t: "Subscribe", p: { action: "acme/fix/list", input: {} } },
    true,
  );
  await vi.waitFor(() => expect(daemon.open("acme/fix/list")).toHaveLength(1));
  const outer = heard();
  const inner = {
    t: "Device",
    k: "inner",
    p: {
      module: { sha256: sha, fetch: { action: fetchAction, input: {} } },
      export: "Recorder",
      props: { tree: { t: "Subscribe", p: { action: "acme/fix/inner", input: {} } } },
    },
  };
  daemon.send("acme/fix/list", snapshot(inner));
  await vi.waitFor(() => expect(daemon.open("acme/fix/inner")).toHaveLength(1));
  daemon.send("acme/fix/inner", snapshot(opener));
  const open = await button(screen.container, "open");
  open.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await vi.waitFor(() => expect(outer).toEqual([["open", { call: view, modifiers: plain }]]));
  expect(heard()).toEqual([]);
  screen.unmount();
});

// What the default Effect logger writes to the console while use runs.
const logLines = async (use: () => Promise<void>): Promise<ReadonlyArray<string>> => {
  const lines: Array<string> = [];
  const log = Object.getOwnPropertyDescriptor(globalThis.console, "log");
  Object.defineProperty(globalThis.console, "log", {
    configurable: true,
    value: (...args: ReadonlyArray<unknown>) => void lines.push(args.map(String).join(" ")),
  });
  try {
    await use();
  } finally {
    if (log !== undefined) Object.defineProperty(globalThis.console, "log", log);
  }
  return lines;
};

it("logs one warning and calls nothing for an open no Device above handles", async () => {
  const lines = await logLines(async () => {
    const { daemon, screen } = await recording({
      t: "Subscribe",
      p: { action: "acme/fix/list", input: {} },
    });
    await vi.waitFor(() => expect(daemon.open("acme/fix/list")).toHaveLength(1));
    daemon.send("acme/fix/list", snapshot(opener, "still here"));
    const open = await button(screen.container, "open");
    open.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(heard()).toEqual([]);
    expect(daemon.calls.map((call) => call.action)).toEqual([fetchAction]);
    expect(screen.text()).toContain("still here");
    screen.unmount();
  });
  expect(lines.filter((line) => line.includes("Cannot open"))).toEqual([
    expect.stringMatching(
      /WARN .*Cannot open acme\/fix\/view: no Device above this Pressable handles opens$/u,
    ),
  ]);
});

const mod = /Mac|iPod|iPhone|iPad/.test(navigator.platform) ? "metaKey" : "ctrlKey";
const key = (
  target: EventTarget,
  type: "keydown" | "keyup",
  init: KeyboardEventInit & { readonly key: string; readonly code: string },
) => {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};

const bindings = [
  { keys: "$mod+KeyK", event: "palette" },
  { keys: "Control+Tab", event: "next" },
  { keys: "Control", on: "keyup", event: "commit" },
  { keys: "Alt+Digit2", event: "space" },
];
const input = { t: "TextInput", p: { value: "", onChangeText: { event: "typed" } } };

it("dispatches a Keys binding that matches, prevents its default, and lets other keys through", async () => {
  const { screen } = await recording({ t: "Keys", p: { bindings }, c: [input] });
  await vi.waitFor(() => expect(screen.container.querySelector("input")).not.toBeNull());
  const body = document.body;
  expect(key(body, "keydown", { key: "k", code: "KeyK", [mod]: true })).toBe(true);
  expect(key(body, "keydown", { key: "Control", code: "ControlLeft", ctrlKey: true })).toBe(false);
  expect(key(body, "keydown", { key: "Tab", code: "Tab", ctrlKey: true })).toBe(true);
  expect(key(body, "keydown", { key: "Tab", code: "Tab", ctrlKey: true, repeat: true })).toBe(true);
  expect(key(body, "keyup", { key: "Control", code: "ControlLeft" })).toBe(true);
  expect(key(body, "keydown", { key: "™", code: "Digit2", altKey: true })).toBe(true);
  expect(key(body, "keydown", { key: "k", code: "KeyK" })).toBe(false);
  await vi.waitFor(() => expect(heard()).toHaveLength(5));
  expect(heard()).toEqual([
    ["palette", { key: "k", repeat: false }],
    ["next", { key: "Tab", repeat: false }],
    ["next", { key: "Tab", repeat: true }],
    ["commit", { key: "Control", repeat: false }],
    ["space", { key: "™", repeat: false }],
  ]);
  screen.unmount();
});

it("fires a bare modifier's keyup binding when that key is released while other modifiers are still held", async () => {
  const { screen } = await recording({
    t: "Keys",
    p: { bindings: [...bindings, { keys: "Control+Shift+Tab", event: "previous" }] },
    c: ["keys"],
  });
  await vi.waitFor(() => expect(screen.text()).toBe("keys"));
  const body = document.body;
  key(body, "keydown", { key: "Control", code: "ControlLeft", ctrlKey: true });
  key(body, "keydown", { key: "Shift", code: "ShiftLeft", ctrlKey: true, shiftKey: true });
  key(body, "keydown", { key: "Tab", code: "Tab", ctrlKey: true, shiftKey: true });
  expect(key(body, "keyup", { key: "Control", code: "ControlLeft", shiftKey: true })).toBe(true);
  key(body, "keyup", { key: "Shift", code: "ShiftLeft" });
  await vi.waitFor(() => expect(heard()).toHaveLength(2));
  expect(heard()).toEqual([
    ["previous", { key: "Tab", repeat: false }],
    ["commit", { key: "Control", repeat: false }],
  ]);
  screen.unmount();
});

it("leaves keys typed into a text input to the input unless the binding is inInputs, and binds nothing once Keys is gone", async () => {
  const { screen, redraw } = await recording({ t: "Keys", p: { bindings }, c: [input] });
  const field = await vi.waitFor(() => {
    const found = screen.container.querySelector("input");
    if (found === null) throw new Error("no input");
    return found;
  });
  expect(key(field, "keydown", { key: "a", code: "KeyA" })).toBe(false);
  expect(key(field, "keydown", { key: "k", code: "KeyK", [mod]: true })).toBe(false);
  redraw({
    t: "Keys",
    p: { bindings: [{ keys: "$mod+KeyK", inInputs: true, event: "palette" }] },
    c: [input, "inInputs"],
  });
  await vi.waitFor(() => expect(screen.text()).toBe("inInputs"));
  expect(key(field, "keydown", { key: "k", code: "KeyK", [mod]: true })).toBe(true);
  redraw({ t: "View", c: [input, "gone"] });
  await vi.waitFor(() => expect(screen.text()).toBe("gone"));
  expect(key(document.body, "keydown", { key: "k", code: "KeyK", [mod]: true })).toBe(false);
  await vi.waitFor(() => expect(heard()).toHaveLength(1));
  expect(heard()).toEqual([["palette", { key: "k", repeat: false }]]);
  screen.unmount();
});

const subscribe = (k: string | undefined, action: string) => ({
  t: "Subscribe",
  ...(k === undefined ? {} : { k }),
  p: { action, input: {} },
});

it.each([
  ["keyed by k, keeps the subscriptions of the nodes beside a removed one", true, []],
  [
    "keyed by place, subscribes again to the node that moves into a removed one's place",
    false,
    ["acme/fix/c"],
  ],
])("%s", async (_, keyed, again) => {
  const named = (k: string) => subscribe(keyed ? k : undefined, `acme/fix/${k}`);
  const { daemon, screen, redraw } = await recording({
    t: "View",
    c: [named("a"), named("b"), named("c")],
  });
  await vi.waitFor(() => expect(daemon.subscriptions.filter((each) => each.open)).toHaveLength(4));
  const before = daemon.subscriptions.length;
  redraw({ t: "View", c: [named("a"), named("c")] });
  await vi.waitFor(() => expect(daemon.open("acme/fix/b")).toHaveLength(0));
  expect(daemon.subscriptions.slice(before).map((each) => each.call.action)).toEqual(again);
  expect(daemon.open("acme/fix/a")).toHaveLength(1);
  expect(daemon.open("acme/fix/c")).toHaveLength(1);
  screen.unmount();
});

it("focuses a TextInput with autoFocus once it mounts", async () => {
  const { screen } = await recording({
    t: "View",
    c: [input, { ...input, p: { ...input.p, autoFocus: true, placeholder: "focused" } }],
  });
  await vi.waitFor(() =>
    expect(document.activeElement?.getAttribute("placeholder")).toBe("focused"),
  );
  screen.unmount();
});

it("draws a View's zIndex", async () => {
  const { screen } = await recording({
    t: "View",
    p: { style: { position: "absolute", zIndex: 10 } },
    c: ["over"],
  });
  await vi.waitFor(() => expect(screen.text()).toBe("over"));
  const over = [...screen.container.querySelectorAll<HTMLElement>("*")].find(
    (element) => element.style.position === "absolute",
  );
  expect(over?.style.zIndex).toBe("10");
  screen.unmount();
});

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

// iOS gives taps no modifiers and the renderer no keys.
const onIos = async (use: () => Promise<void>) => {
  const os = Platform.OS;
  Reflect.set(Platform, "OS", "ios");
  try {
    await use();
  } finally {
    Reflect.set(Platform, "OS", os);
  }
};

it("on iOS, dispatches a press with no modifiers and binds no keys", async () =>
  onIos(async () => {
    const { screen } = await recording({
      t: "Keys",
      p: { bindings },
      c: [{ t: "Pressable", p: { onPress: { event: "hit" }, label: "hit" } }],
    });
    const hit = await button(screen.container, "hit");
    hit.dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true, shiftKey: true }));
    expect(key(document.body, "keydown", { key: "k", code: "KeyK", [mod]: true })).toBe(false);
    await vi.waitFor(() => expect(heard()).toEqual([["hit", plain]]));
    screen.unmount();
  }));
