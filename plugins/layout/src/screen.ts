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
  readonly byCall: ReadonlyMap<string, View>;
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

export const viewOf = (catalog: Catalog, call: Call) =>
  catalog.byCall.get(keyOf(call)) ?? catalog.byAction.get(call.action);

export const isDocument = (catalog: Catalog, call: Call) => viewOf(catalog, call)?.kind !== "tool";

export const titleOf = (screen: Pick<Screen, "layout" | "catalog">, tab: Tab | undefined) =>
  tab === undefined || tab._tag === "Launcher"
    ? "New tab"
    : (screen.layout.titles[keyOf(tab.call)] ??
      viewOf(screen.catalog, tab.call)?.title ??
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

export const withCatalogTitles = (layout: Layout, catalog: Catalog): Layout => {
  let titles = layout.titles;
  for (const space of layout.spaces)
    for (const tab of Object.values(space.tabs)) {
      if (tab._tag !== "View") continue;
      const view = viewOf(catalog, tab.call);
      const key = keyOf(tab.call);
      if (view === undefined || titles[key] === view.title) continue;
      if (view.label === undefined || titles[key] === undefined)
        titles = { ...titles, [key]: view.title };
    }
  return titles === layout.titles ? layout : { ...layout, titles };
};
