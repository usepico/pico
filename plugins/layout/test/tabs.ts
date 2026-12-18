// What pico/layout's Tabs draws, read the way its user sees it, and a Host to mount it on.
import * as Schema from "effect/Schema";
import { type Call, DeviceTree, type Host, type Modifiers } from "@usepico/ui-api";
import { Tabs } from "@usepico/layout/device";

export const note = (id: string): Call => ({ action: "acme/notes/note", input: { id } });
export const beta: Call = { action: "acme/beta/view", input: {} };
export const inspect: Call = { action: "acme/tools/inspect", input: {} };
const opener: Call = { action: "acme/opener/list", input: {} };

export const catalog = [
  { title: "Notes", call: note("1"), kind: "document", label: "acme/notes/title" },
  { title: "Beta", call: beta },
  { title: "Inspector", call: inspect, kind: "tool" },
  { title: "Opener", call: opener, kind: "document" },
] as const;

export const slot = (name: string): Call => ({ action: "pico/ui/slot", input: { slot: name } });

type Node = Exclude<DeviceTree, string>;

export const childrenOf = (tree: DeviceTree): ReadonlyArray<DeviceTree> =>
  typeof tree !== "string" && "c" in tree ? (tree.c ?? []) : [];

export const nodes = (tree: DeviceTree): ReadonlyArray<Node> =>
  typeof tree === "string" ? [] : [tree, ...childrenOf(tree).flatMap(nodes)];

export const texts = (tree: DeviceTree): ReadonlyArray<string> =>
  typeof tree === "string" ? [tree] : childrenOf(tree).flatMap(texts);

export const subscribes = (tree: DeviceTree) =>
  nodes(tree).flatMap((node) => (node.t === "Subscribe" ? [node.p] : []));

export const views = (tree: DeviceTree) =>
  subscribes(tree).filter((call) => call.action !== "pico/ui/slot");

export const keyed = (tree: DeviceTree, prefix: string) =>
  nodes(tree).filter((node) => node.t === "View" && node.k?.startsWith(prefix));

export const styleOf = (node: Node | undefined) => (node?.t === "View" ? node.p?.style : undefined);

const selected = (node: Node) =>
  (styleOf(node)?.backgroundColor ?? "transparent") !== "transparent";

export const labels = (tree: DeviceTree) =>
  nodes(tree).flatMap((node) => (node.t === "Pressable" ? [node.p.label] : []));

export const launcherItems = (tree: DeviceTree) =>
  nodes(tree).flatMap((node) =>
    node.t === "Pressable" && node.p.onPress.event.startsWith("launch:") ? [node.p.label] : [],
  );

// Each Pane as the user sees it: its tab titles, the selected one, whether it has the focus, and
// what its content shows.
export const panes = (tree: DeviceTree) =>
  keyed(tree, "pane:").map((pane) => {
    const tabs = keyed(pane, "tab:");
    return {
      tabs: tabs.map((tab) => labels(tab)[0]),
      active: tabs.filter(selected).map((tab) => labels(tab)[0]),
      focused: styleOf(pane)?.borderColor === "$ring",
      shows:
        views(pane)[0] ??
        (subscribes(pane).length > 0
          ? "launcher"
          : texts(pane).find((each) => each.includes("not available"))),
    };
  });

export const spaces = (tree: DeviceTree) =>
  keyed(tree, "space:").map((space) => {
    const name = texts(space)[0] ?? "";
    return selected(space) ? `[${name}]` : name;
  });

export const switcher = (tree: DeviceTree) => {
  const list = nodes(tree).find((node) => node.k === "switcher");
  if (list === undefined) return undefined;
  return keyed(list, "recent:").map((item) => {
    const title = texts(item).join("");
    return selected(item) ? `[${title}]` : title;
  });
};

// Each Pane's box as left, top, width and height, in percent of the area the Panes fill.
export const boxes = (tree: DeviceTree) =>
  keyed(tree, "pane:").map((pane) => {
    const style = styleOf(pane);
    return [style?.left, style?.top, style?.width, style?.height];
  });

export const paneKeys = (tree: DeviceTree) => keyed(tree, "pane:").map((pane) => pane.k);

export const bindingsOf = (tree: DeviceTree) =>
  typeof tree === "object" && tree.t === "Keys" ? tree.p.bindings : [];

export const plain: Modifiers = { meta: false, shift: false, alt: false, ctrl: false };

// A Host that records what the component renders, saves and asks; until told otherwise, it answers
// each label query the way acme/notes/title does: Note and the id.
export const mount = (
  options: {
    readonly saved?: Schema.Json | undefined;
    readonly props?: Schema.Json;
    readonly answering?: boolean;
  } = {},
) => {
  const renders: Array<DeviceTree> = [];
  const saves: Array<Schema.Json> = [];
  const asked: Array<{ readonly id: string; readonly call: Call }> = [];
  const titleCalls: Array<Call> = [];
  let answering: "titles" | "failures" | "nothing" =
    (options.answering ?? true) ? "titles" : "nothing";
  const host: Host = {
    render: (tree) => renders.push(Schema.decodeSync(DeviceTree)(tree)),
    call: (id, call) => {
      asked.push({ id, call });
      titleCalls.push(call);
    },
    saved: options.saved,
    save: (value) => saves.push(value),
  };
  const instance = Tabs(options.props ?? { views: catalog }, host);
  const answer = () => {
    if (answering === "nothing") return;
    for (const next of asked.splice(0)) {
      const id = next.call.input["id"];
      instance.result(
        next.id,
        answering === "failures"
          ? { _tag: "Failure", error: { code: "disconnected", message: "not connected" } }
          : { _tag: "Success", output: `Note ${typeof id === "string" ? id : "?"}` },
      );
    }
  };
  answer();
  const tree = () => {
    const last = renders.at(-1);
    if (last === undefined) throw new Error("Tabs rendered nothing");
    return last;
  };
  const eventOf = (label: string) => {
    const found = nodes(tree()).find((node) => node.t === "Pressable" && node.p.label === label);
    if (found?.t !== "Pressable") throw new Error(`nothing pressable is labelled ${label}`);
    return found.p.onPress.event;
  };
  return {
    instance,
    eventOf,
    renders,
    saves,
    asked,
    tree,
    titleCalls,
    answerWith: (next: typeof answering) => {
      answering = next;
    },
    open: (call: Call, modifiers: Partial<Modifiers> = {}) => {
      instance.dispatch("open", { call, modifiers: { ...plain, ...modifiers } });
      answer();
    },
    press: (label: string, modifiers: Partial<Modifiers> = {}) => {
      instance.dispatch(eventOf(label), { ...plain, ...modifiers });
      answer();
    },
    key: (event: string) => instance.dispatch(event, { key: "", repeat: false }),
    update: (props: Schema.Json) => {
      instance.update(props);
      answer();
    },
  };
};

export const fresh = [{ tabs: ["New tab"], active: ["New tab"], focused: true, shows: "launcher" }];

export const pane = (id: string, tab: string) => ({
  type: "tabs",
  id,
  tabs: [tab],
  activeTabIndex: 0,
});
// A saved layout of one Space whose root is the given tree, each tab a launcher tab.
export const savedTree = (root: Schema.Json, tabs: ReadonlyArray<string>) => ({
  version: 1,
  spaces: [
    {
      id: "s1",
      root,
      tabs: Object.fromEntries(tabs.map((tab) => [tab, { _tag: "Launcher" }])),
      recent: tabs,
    },
  ],
  current: "s1",
  titles: {},
});
export const splitOf = (children: ReadonlyArray<Schema.Json>, more: object = {}) => ({
  type: "split",
  direction: "row",
  children,
  ...more,
});
export const two = [pane("p1", "t1"), pane("p2", "t2")];
