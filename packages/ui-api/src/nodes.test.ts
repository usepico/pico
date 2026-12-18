import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { DeviceTree, Dragged, KeyPress, Node, Open, Resized } from "@usepico/ui-api";

const decodes = (schema: Schema.Codec<unknown>, value: unknown) =>
  Exit.isSuccess(Schema.decodeUnknownExit(schema)(value));
const decoded = (schema: Schema.Codec<unknown>, value: unknown) =>
  Schema.decodeUnknownSync(schema)(value);

const textInput = { t: "TextInput", p: { value: "", onChangeText: { event: "q" } } };
const toggle = { t: "Switch", p: { value: true, onChange: { event: "done" } } };
const pressCall = {
  t: "Pressable",
  p: { onPress: { call: { action: "acme/jobs/cancel", input: {} } } },
};
const pressEvent = { t: "Pressable", p: { onPress: { event: "toggle" } } };
const subscribe = { t: "Subscribe", p: { action: "acme/a/view", input: {} } };
const device = {
  t: "Device",
  p: {
    module: { sha256: "a".repeat(64), fetch: { action: "acme/notes/device", input: {} } },
    export: "Search",
    props: { query: "milk" },
  },
};

describe("tree kinds", () => {
  it("takes TextInput only in device trees", () => {
    expect(decodes(Node, textInput)).toBe(false);
    expect(decoded(DeviceTree, textInput)).toEqual(textInput);
  });

  it("takes Switch only in device trees", () => {
    expect(decodes(Node, toggle)).toBe(false);
    expect(decoded(DeviceTree, toggle)).toEqual(toggle);
  });

  it("presses name an action in daemon trees and an event in device trees", () => {
    expect(decoded(Node, pressCall)).toEqual(pressCall);
    expect(decodes(DeviceTree, pressCall)).toBe(false);
    expect(decodes(Node, pressEvent)).toBe(false);
    expect(decoded(DeviceTree, pressEvent)).toEqual(pressEvent);
  });

  it("takes Subscribe in both tree kinds, alone and as a child", () => {
    const nested = { t: "View", c: [subscribe] };
    expect(decoded(Node, subscribe)).toEqual(subscribe);
    expect(decoded(Node, nested)).toEqual(nested);
    expect(decoded(DeviceTree, subscribe)).toEqual(subscribe);
    expect(decoded(DeviceTree, nested)).toEqual(nested);
  });

  it("fails a Subscribe whose action is not an action name, in both tree kinds", () => {
    const good = { t: "Subscribe", p: { action: "acme/notes/view", input: {} } };
    const bad = { t: "Subscribe", p: { action: "notes", input: {} } };
    expect(decoded(Node, good)).toEqual(good);
    expect(decoded(DeviceTree, good)).toEqual(good);
    expect(decodes(Node, bad)).toBe(false);
    expect(decodes(DeviceTree, bad)).toBe(false);
  });

  it("takes Device only in daemon trees", () => {
    expect(decoded(Node, device)).toEqual(device);
    expect(decodes(DeviceTree, device)).toBe(false);
  });

  it("takes Theme in both tree kinds", () => {
    const theme = { t: "Theme", p: {}, c: ["x"] };
    expect(decoded(Node, theme)).toEqual(theme);
    expect(decoded(DeviceTree, theme)).toEqual(theme);
  });

  it("checks children against the tree kind of their parent", () => {
    expect(decodes(Node, { t: "View", c: [{ t: "ScrollView", c: [textInput] }] })).toBe(false);
    expect(decodes(DeviceTree, { t: "View", c: [{ t: "Theme", p: {}, c: [device] }] })).toBe(false);
    expect(decodes(DeviceTree, { t: "View", c: [{ t: "ScrollView", c: [textInput] }] })).toBe(true);
  });

  it("fails a node type no tree kind has", () => {
    expect(decodes(Node, { t: "Chart" })).toBe(false);
    expect(decodes(DeviceTree, { t: "Chart" })).toBe(false);
  });
});

describe("leaves", () => {
  it("takes nested Text spans in both tree kinds", () => {
    const text = {
      t: "Text",
      p: { style: { fontFamily: "$font-mono" } },
      c: ["exit ", { t: "Text", p: { style: { color: "$syntax.number" } }, c: ["0"] }],
    };
    expect(decoded(Node, text)).toEqual(text);
    expect(decoded(DeviceTree, text)).toEqual(text);
  });

  it("needs alt text on an Image, whose source is a uri or a fetched sha256", () => {
    const uri = { t: "Image", p: { src: { uri: "https://example.com/a.png" }, alt: "A chart" } };
    const fetched = { t: "Image", p: { src: device.p.module, alt: "A chart" } };
    expect(decoded(Node, uri)).toEqual(uri);
    expect(decoded(DeviceTree, fetched)).toEqual(fetched);
    expect(decodes(Node, { t: "Image", p: { src: { uri: "https://example.com/a.png" } } })).toBe(
      false,
    );
  });

  it("fails a Device module whose sha256 is not 64 lowercase hex digits", () => {
    for (const sha256 of ["abc", "A".repeat(64), "a".repeat(63)])
      expect(
        decodes(Node, { ...device, p: { ...device.p, module: { ...device.p.module, sha256 } } }),
      ).toBe(false);
  });

  it("takes Svg in both tree kinds", () => {
    const svg = { t: "Svg", p: { xml: "<svg/>", width: 10, height: 10, color: "$foreground" } };
    expect(decoded(Node, svg)).toEqual(svg);
    expect(decoded(DeviceTree, svg)).toEqual(svg);
  });

  it("takes ActivityIndicator in both tree kinds", () => {
    const spinner = { t: "ActivityIndicator", p: { size: "small" } };
    expect(decoded(Node, spinner)).toEqual(spinner);
    expect(decoded(DeviceTree, spinner)).toEqual(spinner);
  });

  it("takes a plain string in both tree kinds", () => {
    expect(decoded(Node, "plain text")).toBe("plain text");
    expect(decoded(DeviceTree, "plain text")).toBe("plain text");
  });

  it("drops a prop it does not know", () => {
    expect(
      decoded(Node, { t: "Text", p: { numberOfLines: 2, ellipsizeMode: "tail" }, c: ["log"] }),
    ).toEqual({ t: "Text", p: { numberOfLines: 2 }, c: ["log"] });
  });
});

const open = {
  t: "Pressable",
  p: { onPress: { open: { action: "acme/notes/view", input: { n: 1 } } } },
  c: ["open"],
};
const keys = {
  t: "Keys",
  p: {
    bindings: [
      { keys: "$mod+KeyK", event: "palette", inInputs: true },
      { keys: "Control", on: "keyup", event: "commit" },
    ],
  },
  c: [textInput],
};

describe("input", () => {
  it("keeps a node's k in both tree kinds, on every node type", () => {
    const nodes = [
      { t: "Text", c: ["a"] },
      { t: "View" },
      { t: "ScrollView" },
      pressCall,
      { t: "Theme", p: {} },
      subscribe,
      device,
      { t: "Image", p: { src: { uri: "data:," }, alt: "A" } },
      { t: "Svg", p: { xml: "<svg/>", width: 1, height: 1 } },
      { t: "ActivityIndicator" },
    ];
    for (const node of nodes)
      expect(decoded(Node, { ...node, k: "n1" })).toEqual({ ...node, k: "n1" });
    for (const node of [pressEvent, textInput, toggle, keys, subscribe])
      expect(decoded(DeviceTree, { ...node, k: "n1" })).toEqual({ ...node, k: "n1" });
    expect(decodes(Node, { t: "View", k: 1 })).toBe(false);
  });

  it("presses open a call in daemon trees only, and fail an open that names no action", () => {
    expect(decoded(Node, open)).toEqual(open);
    expect(decodes(DeviceTree, open)).toBe(false);
    expect(
      decodes(Node, { t: "Pressable", p: { onPress: { open: { action: "notes", input: {} } } } }),
    ).toBe(false);
  });

  it("takes a Device that handles opens", () => {
    const opens = { ...device, p: { ...device.p, opens: true } };
    expect(decoded(Node, opens)).toEqual(opens);
    expect(decodes(Node, { ...device, p: { ...device.p, opens: "yes" } })).toBe(false);
  });

  it("takes Keys only in device trees, with children of the device kind", () => {
    expect(decoded(DeviceTree, keys)).toEqual(keys);
    expect(decodes(Node, keys)).toBe(false);
    expect(decodes(DeviceTree, { ...keys, c: [device] })).toBe(false);
  });

  it("fails a binding with a (regex) key or an event type other than keydown and keyup", () => {
    const binding = (fields: object) => ({
      t: "Keys",
      p: { bindings: [{ keys: "Alt+Digit1", event: "space", ...fields }] },
    });
    for (const keys of ["Alt+Digit1", "Control+Shift+Tab", "[Control]+Escape", "g i", "Shift+("])
      expect(decodes(DeviceTree, binding({ keys }))).toBe(true);
    for (const keys of ["Alt+(Digit[1-9])", "(Digit1)", "g (i|j)"])
      expect(decodes(DeviceTree, binding({ keys }))).toBe(false);
    expect(decodes(DeviceTree, binding({ on: "keypress" }))).toBe(false);
  });

  it("takes a ScrollView's reveal and a TextInput's autoFocus", () => {
    const scroll = { t: "ScrollView", p: { horizontal: true, reveal: "t29" }, c: [] };
    const focused = { ...textInput, p: { ...textInput.p, autoFocus: true } };
    expect(decoded(Node, scroll)).toEqual(scroll);
    expect(decoded(DeviceTree, focused)).toEqual(focused);
    expect(decodes(DeviceTree, { ...textInput, p: { ...textInput.p, autoFocus: 1 } })).toBe(false);
  });
});

describe("what device code hears", () => {
  it("decodes an open and a key press as a renderer dispatches them", () => {
    const opened = {
      call: { action: "acme/notes/view", input: { n: 1 } },
      modifiers: { meta: true, shift: false, alt: false, ctrl: true },
    };
    expect(decoded(Open, opened)).toEqual(opened);
    expect(decodes(Open, { call: opened.call, modifiers: { meta: true } })).toBe(false);
    expect(decoded(KeyPress, { key: "Tab", repeat: true })).toEqual({ key: "Tab", repeat: true });
    expect(decodes(KeyPress, { key: "Tab" })).toBe(false);
  });
});

const tab = {
  t: "Pressable",
  p: {
    onPress: { event: "focus:a1" },
    drag: { id: "tab:a1", kind: "tab", ghost: { t: "Text", c: ["a1"] } },
    hoverStyle: { backgroundColor: "$accent" },
  },
  c: ["a1"],
};
const pane = {
  t: "View",
  p: {
    drop: { id: "pane:A", accepts: ["tab"], mode: "zones" },
    onDrag: { event: "drag" },
    hoverStyle: { backgroundColor: "$muted" },
    style: { cursor: "grab" },
  },
};
const bar = { t: "View", p: { drop: { id: "bar:A", accepts: ["tab"], mode: "list", axis: "x" } } };
const splitter = {
  t: "View",
  p: { resize: { event: "split", axis: "y" }, drag: { id: "space:s1", kind: "space" } },
};

describe("drag", () => {
  it("takes drag on Views and Pressables, and drop, resize and onDrag on Views, in device trees", () => {
    for (const node of [tab, pane, bar, splitter]) expect(decoded(DeviceTree, node)).toEqual(node);
  });

  it("takes a ghost that is a device tree", () => {
    const ghost = (tree: unknown) => ({
      t: "View",
      p: { drag: { id: "tab:a1", kind: "tab", ghost: tree } },
    });
    expect(decodes(DeviceTree, ghost({ t: "View", c: [textInput] }))).toBe(true);
    expect(decodes(DeviceTree, ghost(device))).toBe(false);
  });

  it("fails a drop mode, drop axis or resize axis outside its set", () => {
    const view = (p: object) => decodes(DeviceTree, { t: "View", p });
    expect(view({ drop: { id: "g", accepts: ["tab"], mode: "grid" } })).toBe(false);
    expect(view({ drop: { id: "g", accepts: ["tab"], mode: "list", axis: "z" } })).toBe(false);
    expect(view({ drop: { id: "g", accepts: "tab", mode: "plain" } })).toBe(false);
    expect(view({ resize: { event: "split", axis: "z" } })).toBe(false);
    expect(view({ resize: { event: "split" } })).toBe(false);
    expect(view({ drag: { id: "tab:a1" } })).toBe(false);
  });

  it("drops drag, drop, resize and onDrag from daemon trees, and keeps hoverStyle", () => {
    const call = { call: { action: "acme/jobs/cancel", input: {} } };
    expect(decoded(Node, { ...tab, p: { ...tab.p, onPress: call } })).toEqual({
      t: "Pressable",
      p: { onPress: call, hoverStyle: { backgroundColor: "$accent" } },
      c: ["a1"],
    });
    expect(
      decoded(Node, { ...pane, p: { ...pane.p, resize: splitter.p.resize, drag: tab.p.drag } }),
    ).toEqual({
      t: "View",
      p: { hoverStyle: { backgroundColor: "$muted" }, style: { cursor: "grab" } },
    });
  });

  it("checks a hoverStyle as a style", () => {
    expect(decodes(Node, { t: "View", p: { hoverStyle: { cursor: "wait" } } })).toBe(false);
    expect(decodes(DeviceTree, { t: "View", p: { hoverStyle: { borderRadius: "$card" } } })).toBe(
      false,
    );
  });
});

describe("what device code hears of a drag", () => {
  it("decodes each drag event a renderer dispatches", () => {
    const events = [
      { type: "start", drag: "tab:a1", kind: "tab" },
      { type: "over", drag: "tab:a1", drop: "pane:B", zone: "left" },
      { type: "over", drag: "tab:a1", drop: "bar:B", index: 2 },
      { type: "over", drag: "tab:a1", drop: null },
      { type: "drop", drag: "tab:a1", drop: "pane:B", zone: "center" },
      { type: "drop", drag: "tab:a1", drop: "strip" },
      { type: "cancel", drag: "tab:a1" },
    ];
    for (const event of events) expect(decoded(Dragged, event)).toEqual(event);
    expect(decodes(Dragged, { type: "over", drag: "tab:a1", drop: "pane:B", zone: "middle" })).toBe(
      false,
    );
    expect(decodes(Dragged, { type: "drop", drag: "tab:a1", drop: null })).toBe(false);
    expect(decodes(Dragged, { type: "over", drag: "tab:a1", drop: "bar:B", index: 1.5 })).toBe(
      false,
    );
    expect(decodes(Dragged, { type: "move", drag: "tab:a1" })).toBe(false);
  });

  it("decodes a splitter's delta", () => {
    expect(decoded(Resized, { delta: -120, end: false })).toEqual({ delta: -120, end: false });
    expect(decodes(Resized, { delta: 120 })).toBe(false);
  });
});
