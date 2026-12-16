// Compiled by `bun run typecheck` and never run.
import type { DeviceTree, Host, Instance, Node, Outcome } from "@usepico/ui-api";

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

const call = { action: "acme/x/y", input: {} } as const;
// @ts-expect-error tree kinds: Subscribe is daemon-only
export const subscribeInDeviceTree: DeviceTree = { t: "Subscribe", p: call };

// @ts-expect-error style: fontWeight is a closed set
export const heavy: Node = { t: "Text", p: { style: { fontWeight: "900" } } };

// @ts-expect-error style: fontFamily is a font token
export const helvetica: Node = { t: "Text", p: { style: { fontFamily: "Helvetica" } } };

// @ts-expect-error leaves: Image needs alt text
export const noAlt: Node = { t: "Image", p: { src: { uri: "https://example.com/a.png" } } };

export const host: Host = {
  render: (_tree: DeviceTree) => undefined,
  call: (_id, _call) => undefined,
};

// @ts-expect-error device ABI: a host renders device trees, not daemon trees
export const daemonHost: Host = { render: (_tree: Node) => undefined, call: () => undefined };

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
