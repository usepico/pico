import {
  createDragToUpdates,
  createRemoveUpdate,
  type DropInfo,
  getNodeAtPath,
  isSplitNode,
  type MosaicPath,
  type MosaicUpdate,
} from "react-mosaic-component";
import {
  besideUpdate,
  closeTab,
  focus,
  focusedPath,
  front,
  locate,
  newPaneId,
  replaceSpaces,
  type Side,
  spaceOfTab,
  switchTo,
} from "./edit.ts";
import { keyOf, type Layout, type Space, type SpaceId, withSpace } from "./layout.ts";
import { type Pane, type PaneId, paneOf, panesOf, type TabId, type Tree, updated } from "./tree.ts";

export type Place =
  | { readonly _tag: "Pane"; readonly pane: PaneId; readonly zone: Side | "center" }
  | { readonly _tag: "Bar"; readonly pane: PaneId; readonly index: number }
  | { readonly _tag: "Space"; readonly space: SpaceId };

type Found = { readonly path: MosaicPath; readonly pane: Pane };

const paneById = (layout: Layout, id: PaneId) => {
  for (const space of layout.spaces) {
    const found = panesOf(space.root).find(({ pane }) => pane.id === id);
    if (found !== undefined) return { space, ...found };
  }
  return undefined;
};

const insertUpdate = (path: MosaicPath, drop: DropInfo, tab: TabId, added: Pane) => {
  switch (drop.type) {
    case "split":
      return besideUpdate(path, added, drop.position);
    case "tab-reorder":
      return { path, spec: { tabs: { $splice: [[drop.insertIndex, 0, tab]] } } };
    default:
      return { path, spec: { tabs: { $push: [tab] } } };
  }
};

const moveAcross = (
  layout: Layout,
  tab: TabId,
  to: Space,
  path: MosaicPath | undefined,
  drop: DropInfo,
): Layout => {
  const moved = spaceOfTab(layout, tab)?.tabs[tab];
  if (moved === undefined) return layout;
  const same =
    moved._tag === "View"
      ? to.recent.find((each) => {
          const shown = to.tabs[each];
          return shown?._tag === "View" && keyOf(shown.call) === keyOf(moved.call);
        })
      : undefined;
  const left = closeTab(layout, tab);
  if (same !== undefined) return focus(left, same);
  const added = paneOf(newPaneId(left), tab);
  const root =
    to.root === null
      ? added
      : path === undefined
        ? undefined
        : updated(to.root, [insertUpdate(path, drop, tab, added)]);
  if (root === undefined) return layout;
  return withSpace(
    { ...left, current: to.id },
    { ...to, root, tabs: { ...to.tabs, [tab]: moved }, recent: [tab, ...to.recent] },
  );
};

// createDragToUpdates puts a tab leaf dropped on an edge into the split as a bare tab, not a Pane.
const movesWithin = (
  layout: Layout,
  root: Tree,
  tab: TabId,
  source: Found,
  target: Found,
  drop: DropInfo,
): ReadonlyArray<MosaicUpdate<TabId>> => {
  const at = source.pane.tabs.indexOf(tab);
  const tabPath = [...source.path, at];
  const alone = source.pane.tabs.length === 1;
  const same = source.pane.id === target.pane.id;
  switch (drop.type) {
    case "tab-container":
      return same
        ? []
        : createDragToUpdates(root, alone ? source.path : tabPath, target.path, drop);
    case "tab-reorder": {
      if (!same) return createDragToUpdates(root, alone ? source.path : tabPath, target.path, drop);
      const insertIndex = drop.insertIndex > at ? drop.insertIndex - 1 : drop.insertIndex;
      return insertIndex === at
        ? []
        : createDragToUpdates(root, tabPath, target.path, { type: "tab-reorder", insertIndex });
    }
    case "split":
      if (!alone)
        return [
          createRemoveUpdate(root, tabPath),
          besideUpdate(target.path, paneOf(newPaneId(layout), tab), drop.position),
        ];
      return createDragToUpdates(root, source.path, target.path, drop);
    default:
      return [];
  }
};

export const moveTab = (layout: Layout, tab: TabId, place: Place): Layout => {
  const from = spaceOfTab(layout, tab);
  const source = from && locate(from, tab);
  if (from === undefined || from.root === null || source === undefined) return layout;
  if (place._tag === "Space") {
    const to = layout.spaces.find((space) => space.id === place.space);
    if (to === undefined) return layout;
    if (to.id === from.id) return to.id === layout.current ? layout : switchTo(layout, to.id);
    return moveAcross(layout, tab, to, focusedPath(to), { type: "tab-container" });
  }
  const target = paneById(layout, place.pane);
  if (target === undefined) return layout;
  const drop: DropInfo =
    place._tag === "Bar"
      ? { type: "tab-reorder", insertIndex: place.index }
      : place.zone === "center"
        ? { type: "tab-container" }
        : { type: "split", position: place.zone };
  if (target.space.id !== from.id) return moveAcross(layout, tab, target.space, target.path, drop);
  const updates = movesWithin(layout, from.root, tab, source, target, drop);
  if (updates.length === 0) return layout;
  return withSpace(
    { ...layout, current: from.id },
    { ...from, root: updated(from.root, [...updates]), recent: front(from.recent, tab) },
  );
};

export const moveSpace = (layout: Layout, id: SpaceId, index: number): Layout => {
  const at = layout.spaces.findIndex((space) => space.id === id);
  const moved = layout.spaces[at];
  const to = index > at ? index - 1 : index;
  if (moved === undefined || to === at) return layout;
  const rest = layout.spaces.filter((space) => space.id !== id);
  return replaceSpaces(layout, [...rest.slice(0, to), moved, ...rest.slice(to)], layout.current);
};

const leastShare = 20;

export const resize = (
  layout: Layout,
  id: SpaceId,
  path: MosaicPath,
  index: number,
  delta: number,
): Layout => {
  if (delta === 0) return layout;
  const space = layout.spaces.find((each) => each.id === id);
  const root = space?.root ?? null;
  const split = root === null ? null : getNodeAtPath<TabId>(root, path);
  if (space === undefined || root === null || split === null || !isSplitNode(split)) return layout;
  const shares = split.splitPercentages ?? split.children.map(() => 100 / split.children.length);
  const before = shares[index - 1];
  const after = shares[index];
  if (before === undefined || after === undefined) return layout;
  const pair = before + after;
  const least = Math.min(leastShare, pair / 2);
  const next = Math.min(pair - least, Math.max(least, before + delta));
  if (next === before) return layout;
  const set = shares.map((share, at) =>
    at === index - 1 ? next : at === index ? pair - next : share,
  );
  return withSpace(layout, {
    ...space,
    root: updated(root, [{ path, spec: { splitPercentages: { $set: set } } }]),
  });
};
