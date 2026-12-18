// Device code that records what it hears, mounted under a stand-in daemon.
import { expect, vi } from "vitest";
import type * as Schema from "effect/Schema";
import type { DragKit } from "@usepico/renderer";
import { fakeDaemon, freshStore, sha256, shown, snapshot } from "./daemon.tsx";

const root = { action: "acme/app/root", input: {} };
export const fetchAction = "acme/app/device";

// Draws the tree its props give, and records each event it hears. Named recorders write to one list,
// each event after the name; an unnamed one starts a list of its own.
const recorder = `module.exports.Recorder = function (props, host) {
  const heard = props.name === undefined ? [] : (globalThis.heard ?? []);
  globalThis.heard = heard;
  const named = (event) => (props.name === undefined ? event : props.name + " " + event);
  let tree = props.tree;
  host.render(tree);
  return {
    update: (next) => { tree = next.tree; host.render(tree); },
    result: () => {},
    dispatch: (event, value) => { heard.push([named(event), value]); },
    resize: () => {},
    dispose: () => {},
  };
};`;

export const heard = (): ReadonlyArray<readonly [string, Schema.Json]> =>
  Reflect.get(globalThis, "heard") ?? [];

export const forgetHeard = () => {
  Reflect.deleteProperty(globalThis, "heard");
};

export const recorderModule = async () => ({
  sha256: await sha256(recorder),
  fetch: { action: fetchAction, input: {} },
});

const underRoot = async (drag: DragKit | undefined) => {
  const module = await recorderModule();
  const daemon = fakeDaemon({
    [fetchAction]: () => ({ _tag: "Success", output: recorder }),
  });
  const screen = shown([root], daemon.client, freshStore(), drag);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  return { module, daemon, screen };
};

// Recorders, each named in the events it hears; show puts the devices it gets under an action in
// place of the ones before.
export const recorders = async (drag?: DragKit) => {
  const { module, daemon, screen } = await underRoot(drag);
  const device = (name: string, tree: Schema.Json) => ({
    t: "Device",
    k: name,
    p: { module, export: "Recorder", props: { name, tree } },
  });
  const show = (action: string, ...devices: ReadonlyArray<ReturnType<typeof device>>) =>
    daemon.send(action, {
      _tag: "Snapshot",
      rows: devices.map((node, index) => ({ key: node.k, order: String(index), node })),
    });
  return { daemon, screen, device, show, root: root.action };
};

export const recording = async (tree: Schema.Json, opens?: boolean, drag?: DragKit) => {
  const { module, daemon, screen } = await underRoot(drag);
  const device = (props: Schema.Json) => ({
    t: "Device",
    p: {
      module,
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

export const button = async (container: HTMLElement, label: string) =>
  vi.waitFor(() => {
    const found = container.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    if (found === null) throw new Error(`no button labelled ${label}`);
    return found;
  });

export const plain = { meta: false, shift: false, alt: false, ctrl: false };
