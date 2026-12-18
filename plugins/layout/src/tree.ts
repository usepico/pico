import * as Schema from "effect/Schema";
import { type MosaicPath, type MosaicUpdate, updateTree } from "react-mosaic-component";

export const TabId = Schema.String.pipe(Schema.brand("TabId"));
export type TabId = typeof TabId.Type;

export const PaneId = Schema.String.pipe(Schema.brand("PaneId"));
export type PaneId = typeof PaneId.Type;

type PaneOf<Id, Pane> = {
  readonly type: "tabs";
  readonly id: Pane;
  readonly tabs: [Id, ...Array<Id>];
  readonly activeTabIndex: number;
};
type TreeOf<Id, Pane> =
  | PaneOf<Id, Pane>
  | {
      readonly type: "split";
      readonly direction: "row" | "column";
      readonly children: Array<TreeOf<Id, Pane>>;
      readonly splitPercentages?: Array<number>;
    };
export type Pane = PaneOf<TabId, PaneId>;
export type Tree = TreeOf<TabId, PaneId>;

export const TreeSchema: Schema.Codec<Tree, TreeOf<string, string>> = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("tabs"),
    id: PaneId,
    tabs: Schema.mutable(Schema.NonEmptyArray(TabId)),
    activeTabIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }).check(Schema.makeFilter(({ tabs, activeTabIndex }) => activeTabIndex < tabs.length)),
  Schema.Struct({
    type: Schema.Literal("split"),
    direction: Schema.Literals(["row", "column"]),
    children: Schema.mutable(
      Schema.Array(
        Schema.suspend((): Schema.Codec<Tree, TreeOf<string, string>> => TreeSchema),
      ).check(Schema.isMinLength(2)),
    ),
    splitPercentages: Schema.optionalKey(
      Schema.mutable(Schema.Array(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1)))),
    ),
  }).check(
    Schema.makeFilter(
      ({ splitPercentages, children }) =>
        splitPercentages === undefined ||
        (splitPercentages.length === children.length &&
          Math.abs(splitPercentages.reduce((sum, share) => sum + share, 0) - 100) < 0.001),
    ),
  ),
]);

export const paneOf = (id: PaneId, tab: TabId): Pane => ({
  type: "tabs",
  id,
  tabs: [tab],
  activeTabIndex: 0,
});

export const panesOf = (
  root: Tree | null,
  path: MosaicPath = [],
): ReadonlyArray<{ readonly path: MosaicPath; readonly pane: Pane }> =>
  root === null
    ? []
    : root.type === "tabs"
      ? [{ path, pane: root }]
      : root.children.flatMap((child, at) => panesOf(child, [...path, at]));

export interface Box {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

export const percent = (value: number) => `${Number(value.toFixed(4))}%` as const;

const whole: Box = { top: 0, left: 0, width: 100, height: 100 };

type Split = Extract<Tree, { readonly type: "split" }>;

export const sharesOf = (split: Split): ReadonlyArray<number> =>
  split.splitPercentages ?? split.children.map(() => 100 / split.children.length);

const childBoxes = (split: Split, box: Box): ReadonlyArray<Box> => {
  const shares = sharesOf(split);
  const total = shares.reduce((sum, share) => sum + share, 0);
  let offset = 0;
  return split.children.map((_, at) => {
    const part = (shares[at] ?? 0) / total;
    const start = offset;
    offset += part;
    return split.direction === "row"
      ? { ...box, left: box.left + start * box.width, width: part * box.width }
      : { ...box, top: box.top + start * box.height, height: part * box.height };
  });
};

// Each Pane with the box it fills, in percent of the area the tree fills.
export const boxesOf = (
  tree: Tree,
  box: Box = whole,
): ReadonlyArray<{ readonly pane: Pane; readonly box: Box }> => {
  if (tree.type === "tabs") return [{ pane: tree, box }];
  const boxes = childBoxes(tree, box);
  return tree.children.flatMap((child, at) => boxesOf(child, boxes[at] ?? box));
};

export interface Edge {
  readonly path: MosaicPath;
  readonly index: number;
  readonly direction: "row" | "column";
  readonly split: Box;
  readonly after: Box;
}

export const edgesOf = (
  tree: Tree,
  box: Box = whole,
  path: MosaicPath = [],
): ReadonlyArray<Edge> => {
  if (tree.type === "tabs") return [];
  const boxes = childBoxes(tree, box);
  return tree.children.flatMap((child, at) => {
    const own = boxes[at] ?? box;
    const inner = edgesOf(child, own, [...path, at]);
    return at === 0
      ? inner
      : [{ path, index: at, direction: tree.direction, split: box, after: own }, ...inner];
  });
};

// Mosaic types what it answers as its own nodes, which have no Pane id; its updates keep the ids
// and every update pico/layout makes leaves a tree TreeSchema accepts.
const decodeTree = Schema.decodeUnknownSync(TreeSchema);

export const updated = (root: Tree, updates: Array<MosaicUpdate<TabId>>): Tree =>
  decodeTree(updateTree<TabId>(root, updates));

export const activeOf = (pane: Pane): TabId => pane.tabs[pane.activeTabIndex] ?? pane.tabs[0];
