import * as Schema from "effect/Schema";
import {
  type MosaicNode,
  type MosaicPath,
  type MosaicUpdate,
  updateTree,
} from "react-mosaic-component";

export const TabId = Schema.String.pipe(Schema.brand("TabId"));
export type TabId = typeof TabId.Type;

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

export const TreeSchema: Schema.Codec<Tree, TreeOf<string>> = Schema.Union([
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

export const paneOf = (tab: TabId): Pane => ({ type: "tabs", tabs: [tab], activeTabIndex: 0 });

export const panesOf = (
  root: Tree | null,
  path: MosaicPath = [],
): ReadonlyArray<{ readonly path: MosaicPath; readonly pane: Pane }> =>
  root === null
    ? []
    : root.type === "tabs"
      ? [{ path, pane: root }]
      : root.children.flatMap((child, at) => panesOf(child, [...path, at]));

// Mosaic types the tree it answers with bare tab ids as windows and with tab groups that may be
// empty; pico/layout keeps every Pane a tabs node with at least one tab.
const normalized = (node: MosaicNode<TabId>): Tree | null => {
  if (typeof node !== "object") return paneOf(node);
  if (node.type === "split")
    return { ...node, children: node.children.flatMap((child) => normalized(child) ?? []) };
  const [first, ...rest] = node.tabs;
  return first === undefined
    ? null
    : { type: "tabs", tabs: [first, ...rest], activeTabIndex: node.activeTabIndex };
};

export const updated = (root: Tree, updates: Array<MosaicUpdate<TabId>>) =>
  normalized(updateTree<TabId>(root, updates));

export const activeOf = (pane: Pane): TabId => pane.tabs[pane.activeTabIndex] ?? pane.tabs[0];
