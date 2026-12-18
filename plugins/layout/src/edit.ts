import {
  createRemoveUpdate,
  type MosaicNode,
  type MosaicPath,
  type MosaicUpdate,
} from "react-mosaic-component";
import type { Call } from "@usepico/ui-api";
import {
  currentOf,
  emptySpace,
  focusedOf,
  fresh,
  keyOf,
  launcher,
  type Layout,
  paneIdsOf,
  type Space,
  SpaceId,
  type Tab,
  withSpace,
} from "./layout.ts";
import { activeOf, type Pane, PaneId, paneOf, panesOf, TabId, type Tree, updated } from "./tree.ts";

export type How = "tab" | "beside" | "space" | "replace";

const idsOf = (layout: Layout) =>
  new Set<string>([
    ...layout.spaces.map((space) => space.id),
    ...layout.spaces.flatMap((space) => Object.keys(space.tabs)),
    ...layout.spaces.flatMap(paneIdsOf),
  ]);

const unused = (used: ReadonlySet<string>, prefix: string) => {
  let n = 1;
  while (used.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
};

const newTabId = (layout: Layout) => TabId.make(unused(idsOf(layout), "t"));
export const newPaneId = (layout: Layout) => PaneId.make(unused(idsOf(layout), "p"));

export const locate = (space: Space, tab: TabId) =>
  panesOf(space.root).find(({ pane }) => pane.tabs.includes(tab));

export const front = (recent: ReadonlyArray<TabId>, tab: TabId) => [
  tab,
  ...recent.filter((each) => each !== tab),
];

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

export const replaceSpaces = (
  layout: Layout,
  spaces: ReadonlyArray<Space>,
  current: SpaceId,
): Layout => {
  const [first, ...rest] = spaces;
  return first === undefined ? layout : { ...layout, spaces: [first, ...rest], current };
};

export const switchTo = (layout: Layout, space: SpaceId): Layout =>
  layout.spaces.some((each) => each.id === space) ? { ...layout, current: space } : layout;

export const newSpace = (layout: Layout, tab: Tab = launcher): Layout => {
  const id = SpaceId.make(unused(idsOf(layout), "s"));
  const tabId = newTabId(layout);
  const added: Space = { ...emptySpace(id, newPaneId(layout), tabId), tabs: { [tabId]: tab } };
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

const addTab = (layout: Layout, space: Space, path: MosaicPath | undefined, tab: Tab) => {
  const id = newTabId(layout);
  const root =
    space.root === null || path === undefined
      ? (space.root ?? paneOf(newPaneId(layout), id))
      : updated(space.root, [{ path, spec: { tabs: { $push: [id] } } }]);
  return withSpace(
    { ...layout, current: space.id },
    { ...space, root, tabs: { ...space.tabs, [id]: tab }, recent: [id, ...space.recent] },
  );
};

export const focusedPath = (space: Space) => {
  const tab = focusedOf(space);
  return tab === undefined ? undefined : locate(space, tab)?.path;
};

export const newTab = (layout: Layout): Layout => {
  const space = currentOf(layout);
  return addTab(layout, space, focusedPath(space), launcher);
};

export type Side = "left" | "right" | "top" | "bottom";

export const besideUpdate = (path: MosaicPath, added: Pane, side: Side): MosaicUpdate<TabId> => ({
  path,
  spec: {
    $apply: (node: MosaicNode<TabId>): MosaicNode<TabId> => ({
      type: "split",
      direction: side === "left" || side === "right" ? "row" : "column",
      children: side === "left" || side === "top" ? [added, node] : [node, added],
      splitPercentages: [50, 50],
    }),
  },
});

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
    besideUpdate(
      found.path,
      paneOf(newPaneId(layout), id),
      direction === "row" ? "right" : "bottom",
    ),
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
  layout.known[key]?.title === title
    ? layout
    : { ...layout, known: { ...layout.known, [key]: { ...layout.known[key], title } } };
