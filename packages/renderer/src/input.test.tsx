// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { Platform } from "react-native";
import { rgba, snapshot } from "../test/daemon.tsx";
import {
  button,
  fetchAction,
  forgetHeard,
  heard,
  plain,
  recorderModule,
  recording,
} from "../test/recording.tsx";

afterEach(forgetHeard);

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

it("lets a Switch inside a Pressable take its own click without pressing the Pressable", async () => {
  const { screen } = await recording({
    t: "Pressable",
    p: { onPress: { event: "row" }, label: "row" },
    c: [{ t: "Switch", p: { value: false, onChange: { event: "flip" } } }],
  });
  const row = await button(screen.container, "row");
  const toggle = await vi.waitFor(() => {
    const found = screen.container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (found === null) throw new Error("no switch");
    return found;
  });
  toggle.click();
  row.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await vi.waitFor(() => expect(heard()).toHaveLength(2));
  expect(heard()).toEqual([
    ["flip", true],
    ["row", plain],
  ]);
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

it("presses neither a disabled Pressable nor the Pressable around it for a click or a ⌃-click on it", async () => {
  const { screen } = await recording({
    t: "Pressable",
    p: { onPress: { event: "tab" }, label: "tab" },
    c: [{ t: "Pressable", p: { onPress: { event: "close" }, label: "close", disabled: true } }],
  });
  const close = await button(screen.container, "close");
  close.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  close.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, ctrlKey: true, button: 0 }));
  const tab = await button(screen.container, "tab");
  tab.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, ctrlKey: true, button: 0 }));
  await vi.waitFor(() => expect(heard()).toHaveLength(1));
  expect(heard()).toEqual([["tab", { ...plain, ctrl: true }]]);
  screen.unmount();
});

it("draws a Pressable pressed while Enter or Space is held on it, until the key comes up or focus leaves", async () => {
  const pressable = (color: string) => ({
    t: "Pressable",
    p: {
      onPress: { event: "hit" },
      label: "hit",
      style: { backgroundColor: color },
      pressedStyle: { backgroundColor: "#ff0000" },
    },
  });
  const { screen, redraw } = await recording(pressable("#00ff00"));
  const hit = await button(screen.container, "hit");
  const drawn = () => hit.style.backgroundColor;
  const key = (type: string, key: string) =>
    hit.dispatchEvent(new KeyboardEvent(type, { bubbles: true, key }));
  await vi.waitFor(() => expect(drawn()).toBe(rgba("#00ff00")));
  key("keydown", "a");
  // The redraw commits after any state the key set, so its color shows whether "a" pressed.
  redraw(pressable("#0000ff"));
  await vi.waitFor(() => expect(drawn()).not.toBe(rgba("#00ff00")));
  expect(drawn()).toBe(rgba("#0000ff"));
  key("keydown", "Enter");
  await vi.waitFor(() => expect(drawn()).toBe(rgba("#ff0000")));
  key("keyup", "Enter");
  await vi.waitFor(() => expect(drawn()).toBe(rgba("#0000ff")));
  key("keydown", " ");
  await vi.waitFor(() => expect(drawn()).toBe(rgba("#ff0000")));
  hit.dispatchEvent(new FocusEvent("blur"));
  await vi.waitFor(() => expect(drawn()).toBe(rgba("#0000ff")));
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
  const module = await recorderModule();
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
      module,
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
  if (!key(field, "keydown", { key: "a", code: "KeyA" })) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "a");
    field.dispatchEvent(new InputEvent("input", { bubbles: true, data: "a" }));
  }
  expect(key(field, "keydown", { key: "k", code: "KeyK", [mod]: true })).toBe(false);
  await vi.waitFor(() => expect(heard()).toEqual([["typed", "a"]]));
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
  await vi.waitFor(() => expect(heard()).toHaveLength(2));
  expect(heard()).toEqual([
    ["typed", "a"],
    ["palette", { key: "k", repeat: false }],
  ]);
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
