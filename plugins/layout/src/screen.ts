import type { Call } from "@usepico/ui-api";
import { currentOf, keyOf, type Layout, type Space, type Tab } from "./layout.ts";
import type { TabId } from "./tree.ts";

export interface View {
  readonly title: string;
  readonly call: Call;
  readonly kind?: "document" | "tool";
  readonly label?: string;
}

export interface Catalog {
  readonly views: ReadonlyArray<View>;
  readonly byAction: ReadonlyMap<string, View>;
}

export interface Screen {
  readonly layout: Layout;
  readonly catalog: Catalog;
  readonly phone: boolean;
  readonly overlay: Overlay;
}

export type Overlay =
  | { readonly _tag: "None" }
  | { readonly _tag: "Switcher"; readonly order: ReadonlyArray<TabId>; readonly at: number }
  | { readonly _tag: "PhoneList" };

export const isDocument = (catalog: Catalog, call: Call) =>
  catalog.byAction.get(call.action)?.kind !== "tool";

export const titleOf = (screen: Pick<Screen, "layout" | "catalog">, tab: Tab | undefined) =>
  tab === undefined || tab._tag === "Launcher"
    ? "New tab"
    : (screen.layout.titles[keyOf(tab.call)] ??
      screen.catalog.byAction.get(tab.call.action)?.title ??
      tab.call.action);

export const spaceName = (screen: Pick<Screen, "layout" | "catalog">, space: Space) => {
  const named = space.recent
    .map((tab) => space.tabs[tab])
    .find((tab) => tab?._tag === "View" && isDocument(screen.catalog, tab.call));
  return named === undefined ? "New Space" : titleOf(screen, named);
};

export const switchable = (screen: Pick<Screen, "layout" | "catalog">) => {
  const space = currentOf(screen.layout);
  return space.recent.filter((tab) => {
    const each = space.tabs[tab];
    return (
      each !== undefined && (each._tag === "Launcher" || isDocument(screen.catalog, each.call))
    );
  });
};
