// Compiled by `bun run typecheck` and never run.
import type { Component, DeviceTree, Host, Instance, Node, Outcome } from "@usepico/ui-api";

export const card: Node = {
  t: "View",
  p: { style: { padding: 12, borderRadius: "$radius", backgroundColor: "$card" } },
  c: [
    { t: "Text", p: { style: { fontWeight: "600", fontFamily: "$font-mono" } }, c: ["build"] },
    {
      t: "Pressable",
      p: { onPress: { call: { action: "acme/jobs/cancel", input: { id: "j1" } } } },
      c: ["Cancel"],
    },
    { t: "Subscribe", p: { action: "acme/jobs/progress", input: { id: "j1" } } },
  ],
};

export const search: DeviceTree = {
  t: "View",
  c: [
    { t: "TextInput", p: { value: "", onChangeText: { event: "q" } } },
    { t: "Switch", p: { value: true, onChange: { event: "done" } } },
    { t: "Pressable", p: { onPress: { event: "toggle" } }, c: ["show done"] },
  ],
};

const textInput = { value: "", onChangeText: { event: "q" } } as const;
// @ts-expect-error tree kinds: TextInput is device-only
export const textInputInNode: Node = { t: "TextInput", p: textInput };

// @ts-expect-error tree kinds: Switch is device-only
export const switchInNode: Node = { t: "Switch", p: { value: true, onChange: { event: "done" } } };

export const callInDeviceTree: DeviceTree = {
  t: "Pressable",
  // @ts-expect-error tree kinds: a device-tree press names an event, not a call
  p: { onPress: { call: { action: "acme/jobs/cancel", input: {} } } },
};

export const eventInNode: Node = {
  t: "Pressable",
  // @ts-expect-error tree kinds: a daemon-tree press names a call, not an event
  p: { onPress: { event: "toggle" } },
};

const call = { action: "acme/a/view", input: {} } as const;
export const subscribeInNode: Node = { t: "View", c: [{ t: "Subscribe", p: call }] };
export const subscribeInDeviceTree: DeviceTree = { t: "View", c: [{ t: "Subscribe", p: call }] };

const module = { sha256: "a".repeat(64), fetch: { action: "acme/a/device", input: {} } };
export const deviceInNode: Node = { t: "Device", p: { module, export: "Tabs", props: {} } };
export const deviceInDeviceTree: DeviceTree = {
  t: "View",
  // @ts-expect-error tree kinds: Device is daemon-only
  c: [{ t: "Device", p: { module, export: "Tabs", props: {} } }],
};

// @ts-expect-error style: fontWeight is a closed set
export const heavy: Node = { t: "Text", p: { style: { fontWeight: "900" } } };

// @ts-expect-error style: fontFamily is a font token
export const helvetica: Node = { t: "Text", p: { style: { fontFamily: "Helvetica" } } };

// @ts-expect-error leaves: Image needs alt text
export const noAlt: Node = { t: "Image", p: { src: { uri: "https://example.com/a.png" } } };

export const host: Host = {
  render: (_tree: DeviceTree) => undefined,
  call: (_id, _call) => undefined,
  saved: undefined,
  save: (_value) => undefined,
};

export const saves = () => {
  host.save({ tab: "beta", order: [1, 2] });
  // @ts-expect-error device ABI: a host saves JSON, not a function
  host.save(() => 1);
};

// @ts-expect-error device ABI: what a host saved is JSON
export const savedDate: Date | undefined = host.saved;

export const daemonHost: Host = {
  // @ts-expect-error device ABI: a host renders device trees, not daemon trees
  render: (_tree: Node) => undefined,
  call: () => undefined,
  saved: undefined,
  save: () => undefined,
};

export const success: Outcome = { _tag: "Success", output: { ok: true } };

// @ts-expect-error device ABI: an outcome is Success or Failure
export const pending: Outcome = { _tag: "Pending" };

export const instance: Instance = {
  update: () => undefined,
  result: () => undefined,
  dispatch: () => undefined,
  resize: (_size: { readonly width: number; readonly height: number }) => undefined,
  dispose: () => undefined,
};

export const component: Component = (_props, _host) => instance;

// @ts-expect-error device ABI: a component returns an instance
export const noInstance: Component = (_props, _host) => undefined;

// @ts-expect-error device ABI: a component gets Json props, not a typed value
export const typedProps: Component = (_props: { readonly views: number }, _host) => instance;

const opened = { action: "acme/notes/view", input: { n: 1 } } as const;
export const openInNode: Node = {
  t: "View",
  k: "row",
  c: [{ t: "Pressable", k: "open", p: { onPress: { open: opened } }, c: ["open"] }],
};

export const openInDeviceTree: DeviceTree = {
  t: "Pressable",
  // @ts-expect-error tree kinds: a device-tree press names an event, not an open
  p: { onPress: { open: opened } },
};

export const opensDevice: Node = {
  t: "Device",
  p: { module, export: "Layout", props: {}, opens: true },
};

const bindings = [{ keys: "Control", on: "keyup", event: "commit" }] as const;
export const keysInDeviceTree: DeviceTree = { t: "Keys", p: { bindings }, c: [{ t: "View" }] };

// @ts-expect-error tree kinds: Keys is device-only
export const keysInNode: Node = { t: "Keys", p: { bindings } };

export const keyUpOnly: DeviceTree = {
  t: "Keys",
  // @ts-expect-error input: a binding fires on keydown or keyup
  p: { bindings: [{ keys: "Control", on: "keypress", event: "commit" }] },
};

export const revealed: DeviceTree = {
  t: "ScrollView",
  p: { horizontal: true, reveal: "t29", style: { zIndex: 1 } },
  c: [
    { t: "TextInput", k: "t29", p: { value: "", onChangeText: { event: "q" }, autoFocus: true } },
  ],
};

export const dragInDeviceTree: DeviceTree = {
  t: "View",
  p: { onDrag: { event: "drag" }, drop: { id: "bar:a", accepts: ["tab"], mode: "list" } },
  c: [
    {
      t: "Pressable",
      p: {
        onPress: { event: "focus" },
        drag: { id: "tab:a1", kind: "tab", ghost: { t: "Text", c: ["a1"] } },
        hoverStyle: { backgroundColor: "$accent", cursor: "pointer" },
      },
    },
    { t: "View", p: { resize: { event: "split", axis: "x" }, style: { cursor: "col-resize" } } },
  ],
};

// @ts-expect-error tree kinds: drag is device-only
export const dragInNode: Node = { t: "View", p: { drag: { id: "tab:a1", kind: "tab" } } };

export const pressDragInNode: Node = {
  t: "Pressable",
  // @ts-expect-error tree kinds: a daemon-tree Pressable takes no drag
  p: { onPress: { call: opened }, drag: { id: "tab:a1", kind: "tab" } },
};

export const gridDrop: DeviceTree = {
  t: "View",
  // @ts-expect-error drag: a drop's mode is zones, list or plain
  p: { drop: { id: "g", accepts: [], mode: "grid" } },
};

// @ts-expect-error drag: a splitter's axis is x or y
export const zSplitter: DeviceTree = { t: "View", p: { resize: { event: "split", axis: "z" } } };

// @ts-expect-error style: cursor is a closed set
export const waitCursor: Node = { t: "View", p: { style: { cursor: "wait" } } };

const daemonOnly = { t: "Device", p: { module, export: "X", props: {} } } as const;
export const daemonGhost: DeviceTree = {
  t: "View",
  // @ts-expect-error drag: a ghost is a device tree
  p: { drag: { id: "a", kind: "tab", ghost: daemonOnly } },
};
