import type { UiPlugin } from "@usepico/ui/client";

type PanelTree = UiPlugin.PanelTree;
import { sidebarSize } from "../sidebar/sidebar.ts";

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

// A node of a preset's tree with the box it fills.
export interface Laid {
  readonly node: PanelTree;
  readonly box: Box;
  readonly children: ReadonlyArray<Laid>;
}

const limitsOf = (node: PanelTree) =>
  "panel" in node ? { min: node.min ?? 0, max: node.max ?? Infinity } : { min: 0, max: Infinity };

// The lengths of the children along their row or column, which add up to total: a child with a share gets
// that part of total, the others split the rest evenly, and min and max then move what is over or under to
// the children that still have room.
const lengthsOf = (children: ReadonlyArray<PanelTree>, total: number): ReadonlyArray<number> => {
  const shared = children.map((child) => child.share);
  const free = shared.filter((share) => share === undefined).length;
  const used = shared.reduce<number>((sum, share) => sum + (share ?? 0) * total, 0);
  const scale = free === 0 && used > 0 ? total / used : 1;
  const rest = free === 0 ? 0 : Math.max(total - used, 0) / free;
  const limits = children.map(limitsOf);
  const fit = (sizes: ReadonlyArray<number>) =>
    sizes.map((size, at) => {
      const { min, max } = limits[at] ?? { min: 0, max: Infinity };
      return Math.min(max, Math.max(min, size));
    });
  let sizes = fit(shared.map((share) => (share === undefined ? rest : share * total * scale)));
  for (let pass = 0; pass < children.length; pass++) {
    const left = total - sizes.reduce((sum, size) => sum + size, 0);
    const movable = sizes.flatMap((size, at) => {
      const { min, max } = limits[at] ?? { min: 0, max: Infinity };
      return (left > 0 ? size < max : size > min) ? [at] : [];
    });
    if (Math.abs(left) < 0.5 || movable.length === 0) break;
    sizes = fit(
      sizes.map((size, at) => (movable.includes(at) ? size + left / movable.length : size)),
    );
  }
  return sizes;
};

// Where each node of the tree goes in area, with gap between the children of a row or column. The one
// computation behind a preset's small picture, its outline over the Space and the Panels it makes.
export const laidOut = (node: PanelTree, box: Box, gap: number): Laid => {
  if ("panel" in node) return { node, box, children: [] };
  const children = "row" in node ? node.row : node.column;
  const across = "row" in node;
  const total = Math.max(0, (across ? box.width : box.height) - gap * (children.length - 1));
  let at = across ? box.x : box.y;
  return {
    node,
    box,
    children: lengthsOf(children, total).map((length, index) => {
      const part: Box = across
        ? { x: at, y: box.y, width: length, height: box.height }
        : { x: box.x, y: at, width: box.width, height: length };
      at += length + gap;
      return laidOut(children[index] as PanelTree, part, gap);
    }),
  };
};

// The Panels of a laid out tree by name, in the order a row or column lists them.
export const panelBoxes = (laid: Laid): ReadonlyArray<readonly [string, Box]> =>
  "panel" in laid.node ? [[laid.node.panel, laid.box]] : laid.children.flatMap(panelBoxes);

export const gap = 8;

// Where a preset's sidebar and Panels go in the Spaces' area, which keeps 8 px at the right and bottom, and at
// the left when there is no sidebar. The sidebar gives half the gap up to its Panels, as dockview lays it out.
export const previewOf = (
  { sidebar, panels }: { readonly sidebar: boolean; readonly panels: PanelTree },
  size: { readonly width: number; readonly height: number },
) => {
  const left = sidebar ? sidebarSize + gap / 2 : gap;
  const height = Math.max(0, size.height - gap);
  return {
    sidebar: sidebar ? ({ x: 0, y: 0, width: sidebarSize - gap / 2, height } satisfies Box) : null,
    panels: panelBoxes(
      laidOut(panels, { x: left, y: 0, width: Math.max(0, size.width - left - gap), height }, gap),
    ),
  };
};
