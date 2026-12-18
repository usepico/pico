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
      focused: nodes(pane).some((node) => styleOf(node)?.borderColor === "$pico/layout.focus"),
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
    // What the renderer sends the tree's onDrag while a source drags: start, over, drop, cancel.
    drag: (source: { readonly id: string; readonly kind: string }) => {
      const send = (value: Schema.Json) => {
        const onDrag = nodes(tree()).find((node) => node.t === "View" && node.p?.onDrag);
        const event = onDrag?.t === "View" ? onDrag.p?.onDrag?.event : undefined;
        if (event === undefined) throw new Error("no View hears drags");
        instance.dispatch(event, value);
      };
      send({ type: "start", drag: source.id, kind: source.kind });
      const at = (target: { readonly id: string }, where: Hit) => ({
        drag: source.id,
        drop: target.id,
        ...where,
      });
      return {
        over: (target: { readonly id: string } | null, where: Hit = {}) =>
          send(
            target === null
              ? { type: "over", drag: source.id, drop: null }
              : { type: "over", ...at(target, where) },
          ),
        drop: (target: { readonly id: string }, where: Hit = {}) => {
          send({ type: "drop", ...at(target, where) });
          answer();
        },
        cancel: () => send({ type: "cancel", drag: source.id }),
      };
    },
    update: (props: Schema.Json) => {
      instance.update(props);
      answer();
    },
  };
};

type Hit = { readonly zone?: string; readonly index?: number };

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
  known: {},
});
export const splitOf = (children: ReadonlyArray<Schema.Json>, more: object = {}) => ({
  type: "split",
  direction: "row",
  children,
  ...more,
});
export const two = [pane("p1", "t1"), pane("p2", "t2")];

type ViewNode = Extract<Node, { readonly t: "View" }>;

const viewsIn = (tree: DeviceTree) =>
  nodes(tree).filter((node): node is ViewNode => node.t === "View");

// The chip a user sees with the given title: a tab's, or a Space's when the title starts with
// "Space ".
const chipOf = (tree: DeviceTree, title: string) => {
  const found = viewsIn(tree).find(
    (node) =>
      (node.k?.startsWith("tab:") === true || node.k?.startsWith("space:") === true) &&
      labels(node)[0] === title,
  );
  if (found === undefined) throw new Error(`no chip is titled ${title}`);
  return found;
};

const paneWith = (tree: DeviceTree, tab: string) => {
  const found = keyed(tree, "pane:").find((pane) =>
    keyed(pane, "tab:").some((chip) => labels(chip)[0] === tab),
  );
  if (found === undefined) throw new Error(`no Pane holds ${tab}`);
  return found;
};

const dropIn = (tree: DeviceTree, mode: "zones" | "list" | "plain") => {
  const found = viewsIn(tree).find((node) => node.p?.drop?.mode === mode);
  if (found?.p?.drop === undefined) throw new Error(`nothing takes drops as ${mode}`);
  return found.p.drop;
};

export const dragOf = (tree: DeviceTree, title: string) => {
  const drag = chipOf(tree, title).p?.drag;
  if (drag === undefined) throw new Error(`${title} is no drag source`);
  return drag;
};

// The drop targets the tree declares: the Pane that holds a tab, that Pane's tab bar, a Space's
// chip, and the Space strip.
export const paneDrop = (tree: DeviceTree, tab: string) => dropIn(paneWith(tree, tab), "zones");
export const barDrop = (tree: DeviceTree, tab: string) => dropIn(paneWith(tree, tab), "list");
export const chipDrop = (tree: DeviceTree, space: string) =>
  dropIn(chipOf(tree, `Space ${space}`), "plain");
export const stripDrop = (tree: DeviceTree) => {
  const found = viewsIn(tree).find(
    (node) => node.p?.drop?.mode === "list" && node.p.drop.accepts.includes("space"),
  );
  if (found?.p?.drop === undefined) throw new Error("no Space strip takes drops");
  return found.p.drop;
};

// What a drag shows: each drop indicator as the tabs of its Pane and the part it covers, each
// insertion line as the chip it is drawn at and on which side, the tab bars tinted, and the
// Space chips outlined.
export const dragMarks = (tree: DeviceTree) => ({
  zones: keyed(tree, "pane:").flatMap((pane) =>
    keyed(pane, "drop:").map((mark) => ({
      tabs: keyed(pane, "tab:").map((chip) => labels(chip)[0]),
      zone: mark.k?.slice("drop:".length),
    })),
  ),
  lines: viewsIn(tree).flatMap((node) => {
    const line = (node.c ?? []).find(
      (child) => typeof child === "object" && child.t === "View" && child.k === "insert",
    );
    const style = typeof line === "object" ? styleOf(line) : undefined;
    return style === undefined
      ? []
      : [`${style.left === undefined ? "after" : "before"} ${labels(node)[0]}`];
  }),
  tinted: keyed(tree, "pane:").flatMap((pane) =>
    viewsIn(pane).some(
      (node) => styleOf(node)?.opacity === 0.14 && styleOf(node)?.backgroundColor !== undefined,
    )
      ? [keyed(pane, "tab:").map((chip) => labels(chip)[0])]
      : [],
  ),
  outlined: viewsIn(tree).flatMap((node) =>
    (node.c ?? []).some(
      (child) => typeof child === "object" && child.t === "View" && child.k === "hot",
    )
      ? [labels(node)[0]]
      : [],
  ),
});

// Each drop indicator's part of its Pane, then its fill and its border layer.
export const dropBoxes = (tree: DeviceTree) =>
  keyed(tree, "pane:").flatMap((pane) =>
    keyed(pane, "drop:").map((mark) => [
      styleOf(mark),
      ...childrenOf(mark).map((layer) => (typeof layer === "object" ? styleOf(layer) : undefined)),
    ]),
  );

export const noMarks = { zones: [], lines: [], tinted: [], outlined: [] };

// A drag ghost's background and the color of its text.
export const ghostColors = (ghost: DeviceTree | undefined) => {
  const box = typeof ghost === "object" ? ghost : undefined;
  const label = box === undefined ? undefined : nodes(box).find((node) => node.t === "Text");
  return {
    background: styleOf(box)?.backgroundColor,
    text: label?.t === "Text" ? label.p?.style?.color : undefined,
  };
};

// Each insertion line's width and color.
export const insertLines = (tree: DeviceTree) =>
  viewsIn(tree)
    .filter((node) => node.k === "insert")
    .map((node) => ({ width: styleOf(node)?.width, color: styleOf(node)?.backgroundColor }));

export const splitters = (tree: DeviceTree) =>
  keyed(tree, "edge:").map((edge) => {
    const node = edge.t === "View" ? edge : undefined;
    const style = styleOf(edge);
    return {
      resize: node?.p?.resize,
      at: [style?.left, style?.top, style?.width, style?.height],
      cursor: style?.cursor,
      shown: style?.opacity,
      hover: node?.p?.hoverStyle?.opacity,
    };
  });

// Each ScrollView as the renderer keys it among its siblings (its k, else its place), and the
// chip it keeps in view.
export const scrollViews = (tree: DeviceTree) =>
  nodes(tree).flatMap((node) =>
    childrenOf(node).flatMap((child, at) =>
      typeof child === "object" && child.t === "ScrollView"
        ? [{ key: child.k ?? `#${at}`, reveal: child.p?.reveal }]
        : [],
    ),
  );

// Every drag, drop, resize or onDrag prop anywhere in the tree.
export const gestureProps = (tree: DeviceTree) =>
  nodes(tree).flatMap((node) =>
    node.t === "View" || node.t === "Pressable"
      ? Object.keys(node.p ?? {}).filter((key) =>
          ["drag", "drop", "resize", "onDrag"].includes(key),
        )
      : [],
  );
