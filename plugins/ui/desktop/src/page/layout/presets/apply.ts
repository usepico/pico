import type { AddPanelPositionOptions, DockviewGroupPanel, IDockviewPanel } from "dockview";
import type { ShownTab } from "@usepico/ui/client";
import type { ReadyPreset } from "@usepico/ui-page/front-end";
import type { Tab } from "@usepico/ui-page/tab";
import type { Limits } from "../../service/layout-store.ts";
import type { Space } from "../space.ts";
import { gap, type Laid, laidOut } from "./boxes.ts";
import { boundsOf } from "./limits.ts";

const limitsOf = (laid: Laid, across: boolean): Limits | undefined => {
  const { node } = laid;
  if (
    !("panel" in node) ||
    (node.min === undefined && node.max === undefined && node.share === undefined)
  )
    return undefined;
  return across
    ? {
        ...(node.min === undefined ? {} : { minimumWidth: node.min }),
        ...(node.max === undefined ? {} : { maximumWidth: node.max }),
        ...(node.share === undefined ? {} : { widthShare: node.share }),
      }
    : {
        ...(node.min === undefined ? {} : { minimumHeight: node.min }),
        ...(node.max === undefined ? {} : { maximumHeight: node.max }),
        ...(node.share === undefined ? {} : { heightShare: node.share }),
      };
};

// Splits the Space's one empty Panel as the preset's tree says, with the sizes and limits it gives, and
// opens each Panel's tabs in it, the first of them shown. Answers the Panel made for each name. A group
// added next to the one before it takes its size from that one, so each is asked for its own size and that of
// the ones after it.
export const layOut = (
  space: Space,
  { panels }: Pick<ReadyPreset, "panels">,
  tabs: Readonly<Record<string, ReadonlyArray<ShownTab> | undefined>>,
  addTab: (space: Space, tab: Tab, position: AddPanelPositionOptions) => IDockviewPanel,
): ReadonlyMap<string, DockviewGroupPanel> => {
  const first = space.api.groups.find((group) => group.api.location.type === "grid");
  if (first === undefined) return new Map();
  const names = new Map<string, DockviewGroupPanel>();
  const { width, height } = first.api;
  const place = (laid: Laid, group: DockviewGroupPanel) => {
    const { node } = laid;
    if ("panel" in node) {
      names.set(node.panel, group);
      return;
    }
    const across = "row" in node;
    const length = (each: Laid) => (across ? each.box.width : each.box.height);
    const groups = [group];
    let later = laid.children.slice(1).reduce((sum, each) => sum + length(each), 0);
    laid.children.slice(1).forEach((each, at) => {
      const size = Math.round(later);
      groups.push(
        space.api.addGroup({
          referenceGroup: groups[at] ?? group,
          direction: across ? "right" : "below",
          skipSetActive: true,
          ...(size <= 0 ? {} : across ? { initialWidth: size } : { initialHeight: size }),
        }),
      );
      later -= length(each);
    });
    laid.children.forEach((each, at) => {
      const own = groups[at];
      if (own === undefined) return;
      const limits = limitsOf(each, across);
      if (limits !== undefined) {
        space.limits[own.id] = limits;
        own.api.setConstraints(boundsOf(limits));
      }
      place(each, own);
    });
  };
  place(laidOut(panels, { x: 0, y: 0, width, height }, gap), first);
  for (const [name, group] of names)
    for (const tab of tabs[name] ?? []) addTab(space, tab, { referenceGroup: group.id });
  for (const [name, group] of names) {
    const [shown] = group.panels;
    if (shown !== undefined && (tabs[name] ?? []).length > 0) shown.api.setActive();
  }
  const [main] = names.values();
  main?.api.setActive();
  return names;
};
