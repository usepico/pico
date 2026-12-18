import type { Dragged } from "@usepico/ui-api";
import { moveSpace, moveTab, type Place } from "./move.ts";
import { type Layout, SpaceId } from "./layout.ts";
import { PaneId, TabId } from "./tree.ts";

export type Item =
  | { readonly _tag: "Tab"; readonly tab: TabId }
  | { readonly _tag: "Space"; readonly space: SpaceId };

export type Target = Place | { readonly _tag: "Strip"; readonly index: number };

export const kinds = { tab: "tab", space: "space" } as const;

export const dragId = (item: Item) =>
  item._tag === "Tab" ? `tab:${item.tab}` : `space:${item.space}`;

export const dropId = {
  pane: (pane: PaneId) => `pane:${pane}`,
  bar: (pane: PaneId) => `bar:${pane}`,
  chip: (space: SpaceId) => `chip:${space}`,
  strip: "strip",
} as const;

const split = (id: string) => {
  const at = id.indexOf(":");
  return at < 0 ? { head: id, rest: "" } : { head: id.slice(0, at), rest: id.slice(at + 1) };
};

export const itemOf = (drag: string): Item | undefined => {
  const { head, rest } = split(drag);
  return head === "tab"
    ? { _tag: "Tab", tab: TabId.make(rest) }
    : head === "space"
      ? { _tag: "Space", space: SpaceId.make(rest) }
      : undefined;
};

type Hit = Omit<Extract<Dragged, { readonly type: "drop" }>, "type" | "drag">;

export const targetOf = ({ drop, zone, index }: Hit): Target | undefined => {
  const { head, rest } = split(drop);
  switch (head) {
    case "pane":
      return zone === undefined ? undefined : { _tag: "Pane", pane: PaneId.make(rest), zone };
    case "bar":
      return index === undefined ? undefined : { _tag: "Bar", pane: PaneId.make(rest), index };
    case "chip":
      return { _tag: "Space", space: SpaceId.make(rest) };
    case "strip":
      return index === undefined ? undefined : { _tag: "Strip", index };
    default:
      return undefined;
  }
};

export const dropped = (layout: Layout, item: Item, target: Target): Layout =>
  item._tag === "Tab"
    ? target._tag === "Strip"
      ? layout
      : moveTab(layout, item.tab, target)
    : target._tag === "Strip"
      ? moveSpace(layout, item.space, target.index)
      : layout;
