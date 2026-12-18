import * as Schema from "effect/Schema";
import {
  createRemoveUpdate,
  getLeaves,
  type MosaicNode,
  type MosaicPath,
  type MosaicUpdate,
  updateTree,
} from "react-mosaic-component";
import { Call } from "@usepico/ui-api";

export const TabId = Schema.String.pipe(Schema.brand("TabId"));
export type TabId = typeof TabId.Type;
export const SpaceId = Schema.String.pipe(Schema.brand("SpaceId"));
export type SpaceId = typeof SpaceId.Type;

type PaneOf<Id> = {
  readonly type: "tabs";
  readonly tabs: [Id, ...Array<Id>];
  readonly activeTabIndex: number;
};
type TreeOf<Id> =
  | PaneOf<Id>
  | {
      readonly type: "split";
      readonly direction: "row" | "column";
      readonly children: Array<TreeOf<Id>>;
      readonly splitPercentages?: Array<number>;
    };
export type Pane = PaneOf<TabId>;
export type Tree = TreeOf<TabId>;

const TreeSchema: Schema.Codec<Tree, TreeOf<string>> = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("tabs"),
    tabs: Schema.mutable(Schema.NonEmptyArray(TabId)),
    activeTabIndex: Schema.Int,
  }),
  Schema.Struct({
    type: Schema.Literal("split"),
    direction: Schema.Literals(["row", "column"]),
    children: Schema.mutable(
      Schema.Array(Schema.suspend((): Schema.Codec<Tree, TreeOf<string>> => TreeSchema)),
    ),
    splitPercentages: Schema.optionalKey(Schema.mutable(Schema.Array(Schema.Finite))),
  }),
]);

const Tab = Schema.Union([
  Schema.TaggedStruct("Launcher", {}),
  Schema.TaggedStruct("View", { call: Call }),
]);
export type Tab = typeof Tab.Type;

// recent lists every tab of the Space, most recently focused first: its first tab is the focused
// one, and each Pane shows the one of its tabs that comes first in it.
const Space = Schema.Struct({
  id: SpaceId,
  root: Schema.NullOr(TreeSchema),
  tabs: Schema.Record(Schema.String, Tab),
  recent: Schema.Array(TabId),
});
export type Space = typeof Space.Type;

// titles holds the last title each open call's label query answered, by the call's key.
const LayoutSchema = Schema.Struct({
  version: Schema.Literal(1),
  spaces: Schema.NonEmptyArray(Space),
  current: SpaceId,
  titles: Schema.Record(Schema.String, Schema.String),
});
export type Layout = typeof LayoutSchema.Type;

export type How = "tab" | "beside" | "space" | "replace";

const canonical = (value: Schema.Json): Schema.Json =>
  Array.isArray(value)
    ? value.map(canonical)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, item]) => [key, canonical(item)]),
        )
      : value;

export const keyOf = (call: Call) => JSON.stringify([call.action, canonical(call.input)]);

const launcher: Tab = { _tag: "Launcher" };

const paneOf = (tab: TabId): Pane => ({ type: "tabs", tabs: [tab], activeTabIndex: 0 });

const idsOf = (layout: Layout) =>
  new Set<string>([
    ...layout.spaces.map((space) => space.id),
    ...layout.spaces.flatMap((space) => Object.keys(space.tabs)),
  ]);

const unused = (used: ReadonlySet<string>, prefix: string) => {
  let n = 1;
  while (used.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
};

const newTabId = (layout: Layout) => TabId.make(unused(idsOf(layout), "t"));

export const panesOf = (
  root: Tree | null,
  path: MosaicPath = [],
): ReadonlyArray<{ readonly path: MosaicPath; readonly pane: Pane }> =>
  root === null
    ? []
    : root.type === "tabs"
      ? [{ path, pane: root }]
      : root.children.flatMap((child, at) => panesOf(child, [...path, at]));

// Mosaic answers a tree whose windows may be bare tab ids, and whose tab groups or splits may have
// emptied; pico/layout keeps every Pane a tabs node with at least one tab, and every split with
// two children or more.
const normalized = (node: MosaicNode<TabId> | null): Tree | null => {
  if (node === null) return null;
  if (typeof node !== "object") return paneOf(node);
  if (node.type === "tabs") {
    const [first, ...rest] = node.tabs;
    return first === undefined
      ? null
      : { type: "tabs", tabs: [first, ...rest], activeTabIndex: node.activeTabIndex };
  }
  const children = node.children.flatMap((child) => normalized(child) ?? []);
  const [only] = children;
  if (children.length === 1 && only !== undefined) return only;
  return children.length === 0 ? null : { ...node, children };
};

const updated = (root: Tree, updates: Array<MosaicUpdate<TabId>>) =>
  normalized(updateTree<TabId>(root, updates));

const locate = (space: Space, tab: TabId) =>
  panesOf(space.root).find(({ pane }) => pane.tabs.includes(tab));

export const activeOf = (pane: Pane): TabId => pane.tabs[pane.activeTabIndex] ?? pane.tabs[0];

export const currentOf = (layout: Layout): Space =>
  layout.spaces.find((space) => space.id === layout.current) ?? layout.spaces[0];

export const focusedOf = (space: Space): TabId | undefined => space.recent[0];

const settle = (space: Space): Space => {
  if (space.root === null) return space;
  const updates = panesOf(space.root).map(({ path, pane }) => {
    const shown = space.recent.find((tab) => pane.tabs.includes(tab)) ?? activeOf(pane);
    return { path, spec: { activeTabIndex: { $set: pane.tabs.indexOf(shown) } } };
  });
  return { ...space, root: updated(space.root, updates) };
};

type Spaces = Layout["spaces"];

const mapSpaces = (spaces: Spaces, f: (space: Space) => Space): Spaces => {
  const [first, ...rest] = spaces;
  return [f(first), ...rest.map(f)];
};

const withSpace = (layout: Layout, next: Space): Layout => ({
  ...layout,
  spaces: mapSpaces(layout.spaces, (space) => (space.id === next.id ? settle(next) : space)),
});

const front = (recent: ReadonlyArray<TabId>, tab: TabId) => [
  tab,
  ...recent.filter((each) => each !== tab),
];

const emptySpace = (id: SpaceId, tab: TabId): Space => ({
  id,
  root: paneOf(tab),
  tabs: { [tab]: launcher },
  recent: [tab],
});

export const fresh = (): Layout => ({
  version: 1,
  spaces: [emptySpace(SpaceId.make("s1"), TabId.make("t1"))],
  current: SpaceId.make("s1"),
  titles: {},
});

const consistent = (layout: Layout) => {
  const spaceIds = layout.spaces.map((space) => space.id);
  const tabIds = layout.spaces.flatMap((space) => getLeaves<TabId>(space.root));
  const same = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
    a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");
  return (
    new Set(spaceIds).size === spaceIds.length &&
    spaceIds.includes(layout.current) &&
    new Set(tabIds).size === tabIds.length &&
    layout.spaces.every((space) => {
      const leaves = getLeaves<TabId>(space.root);
      return same(leaves, Object.keys(space.tabs)) && same(leaves, space.recent);
    })
  );
};

const decodeLayout = Schema.decodeUnknownOption(LayoutSchema);

export const restore = (saved: Schema.Json | undefined): Layout => {
  const decoded = decodeLayout(saved);
  if (decoded._tag === "None" || !consistent(decoded.value)) return fresh();
  const layout = decoded.value;
  return { ...layout, spaces: mapSpaces(layout.spaces, settle) };
};

export const encode = (layout: Layout): Schema.Json => Schema.encodeSync(LayoutSchema)(layout);

export const spaceOfTab = (layout: Layout, tab: TabId) =>
  layout.spaces.find((space) => tab in space.tabs);

export const focus = (layout: Layout, tab: TabId): Layout => {
  const space = spaceOfTab(layout, tab);
  if (space === undefined) return layout;
  return withSpace(
    { ...layout, current: space.id },
    { ...space, recent: front(space.recent, tab) },
  );
};

const replaceSpaces = (layout: Layout, spaces: ReadonlyArray<Space>, current: SpaceId): Layout => {
  const [first, ...rest] = spaces;
  return first === undefined ? layout : { ...layout, spaces: [first, ...rest], current };
};

export const switchTo = (layout: Layout, space: SpaceId): Layout =>
  layout.spaces.some((each) => each.id === space) ? { ...layout, current: space } : layout;

export const newSpace = (layout: Layout, tab: Tab = launcher): Layout => {
  const id = SpaceId.make(unused(idsOf(layout), "s"));
  const tabId = newTabId(layout);
  const added: Space = { ...emptySpace(id, tabId), tabs: { [tabId]: tab } };
  const at = layout.spaces.findIndex((space) => space.id === layout.current) + 1;
  return replaceSpaces(
    layout,
    [...layout.spaces.slice(0, at), added, ...layout.spaces.slice(at)],
    id,
  );
};

export const closeSpace = (layout: Layout, id: SpaceId): Layout => {
  const at = layout.spaces.findIndex((space) => space.id === id);
  if (at < 0) return layout;
  const left = layout.spaces.filter((space) => space.id !== id);
  const neighbour = left[Math.max(0, at - 1)];
  if (neighbour === undefined) return fresh();
  return replaceSpaces(layout, left, layout.current === id ? neighbour.id : layout.current);
};

// Adds a tab to the Space's Pane at path, or as the Space's first Pane when it has none, and
// focuses it.
const addTab = (layout: Layout, space: Space, path: MosaicPath | undefined, tab: Tab) => {
  const id = newTabId(layout);
  const root =
    space.root === null || path === undefined
      ? (space.root ?? paneOf(id))
      : updated(space.root, [{ path, spec: { tabs: { $push: [id] } } }]);
  return withSpace(
    { ...layout, current: space.id },
    { ...space, root, tabs: { ...space.tabs, [id]: tab }, recent: [id, ...space.recent] },
  );
};

const focusedPath = (space: Space) => {
  const tab = focusedOf(space);
  return tab === undefined ? undefined : locate(space, tab)?.path;
};

export const newTab = (layout: Layout): Layout => {
  const space = currentOf(layout);
  return addTab(layout, space, focusedPath(space), launcher);
};

const splitAt = (
  layout: Layout,
  space: Space,
  tab: TabId,
  direction: "row" | "column",
  added: Tab,
): Layout => {
  const found = locate(space, tab);
  if (space.root === null || found === undefined) return layout;
  const id = newTabId(layout);
  const root = updated(space.root, [
    {
      path: found.path,
      spec: {
        $set: {
          type: "split",
          direction,
          children: [found.pane, paneOf(id)],
          splitPercentages: [50, 50],
        },
      },
    },
  ]);
  return withSpace(
    { ...layout, current: space.id },
    { ...space, root, tabs: { ...space.tabs, [id]: added }, recent: [id, ...space.recent] },
  );
};

export const split = (layout: Layout, tab: TabId, direction: "row" | "column"): Layout => {
  const space = spaceOfTab(layout, tab);
  return space === undefined ? layout : splitAt(layout, space, tab, direction, launcher);
};

const without = (space: Space, gone: ReadonlyArray<TabId>, root: Tree | null): Space => ({
  ...space,
  root,
  tabs: Object.fromEntries(
    Object.entries(space.tabs).filter(([id]) => !gone.some((tab) => tab === id)),
  ),
  recent: space.recent.filter((tab) => !gone.includes(tab)),
});

const removePane = (root: Tree, path: MosaicPath): Tree | null =>
  path.length === 0 ? null : updated(root, [createRemoveUpdate(root, path)]);

export const closePane = (layout: Layout, tab: TabId): Layout => {
  const space = spaceOfTab(layout, tab);
  const found = space && locate(space, tab);
  if (space === undefined || space.root === null || found === undefined) return layout;
  return withSpace(layout, without(space, found.pane.tabs, removePane(space.root, found.path)));
};

// Closing the focused tab focuses the tab its Pane used most recently, so focus stays in the Pane.
export const closeTab = (layout: Layout, tab: TabId): Layout => {
  const space = spaceOfTab(layout, tab);
  const found = space && locate(space, tab);
  if (space === undefined || space.root === null || found === undefined) return layout;
  if (found.pane.tabs.length === 1) return closePane(layout, tab);
  const root = updated(space.root, [
    createRemoveUpdate(space.root, [...found.path, found.pane.tabs.indexOf(tab)]),
  ]);
  const left = without(space, [tab], root);
  const next = left.recent.find((each) => found.pane.tabs.includes(each));
  return withSpace(
    layout,
    focusedOf(space) === tab && next !== undefined
      ? { ...left, recent: front(left.recent, next) }
      : left,
  );
};

export const replaceTab = (layout: Layout, tab: TabId, call: Call): Layout => {
  const space = spaceOfTab(layout, tab);
  if (space === undefined) return layout;
  return focus(
    withSpace(layout, { ...space, tabs: { ...space.tabs, [tab]: { _tag: "View", call } } }),
    tab,
  );
};

const viewTab = (call: Call): Tab => ({ _tag: "View", call });

// Where an open lands: a tab of the current Space that shows the same call gets the focus,
// except for a new Space, which always opens anew.
export const open = (
  layout: Layout,
  call: Call,
  how: How,
  isDocument: (call: Call) => boolean,
): Layout => {
  if (how === "space") return newSpace(layout, viewTab(call));
  const space = currentOf(layout);
  const key = keyOf(call);
  const same = space.recent.find((tab) => {
    const each = space.tabs[tab];
    return each?._tag === "View" && keyOf(each.call) === key;
  });
  if (same !== undefined) return focus(layout, same);
  const focused = focusedOf(space);
  const focusedTab = focused === undefined ? undefined : space.tabs[focused];
  if (focused === undefined || space.root === null)
    return addTab(layout, space, undefined, viewTab(call));
  if (how === "replace" || (how === "tab" && focusedTab?._tag === "Launcher"))
    return replaceTab(layout, focused, call);
  if (how === "beside") return splitAt(layout, space, focused, "row", viewTab(call));
  const shows = (tab: TabId) => {
    const found = locate(space, tab);
    const shown = found && space.tabs[activeOf(found.pane)];
    return shown?._tag === "View" && isDocument(shown.call) ? found : undefined;
  };
  const target = space.recent.map(shows).find((found) => found !== undefined);
  return addTab(layout, space, (target ?? locate(space, focused))?.path, viewTab(call));
};

export const setTitle = (layout: Layout, key: string, title: string): Layout =>
  layout.titles[key] === title ? layout : { ...layout, titles: { ...layout.titles, [key]: title } };

// Drops the titles of calls no tab shows any more.
export const pruned = (layout: Layout): Layout => {
  const open = new Set(
    layout.spaces.flatMap((space) =>
      Object.values(space.tabs).flatMap((tab) => (tab._tag === "View" ? [keyOf(tab.call)] : [])),
    ),
  );
  const kept = Object.entries(layout.titles).filter(([key]) => open.has(key));
  return kept.length === Object.keys(layout.titles).length
    ? layout
    : { ...layout, titles: Object.fromEntries(kept) };
};
