import type { OpenRequest } from "@usepico/ui-page/front-end";

export interface PanelState {
  readonly id: string;
  readonly active: string | undefined;
  readonly tabs: ReadonlyArray<{
    readonly id: string;
    readonly feature: string;
    readonly identity: string;
  }>;
}

export type Decision =
  | { readonly _tag: "Focus"; readonly tab: string }
  | { readonly _tag: "Add"; readonly panel: string }
  | { readonly _tag: "SplitRight"; readonly panel: string }
  | { readonly _tag: "Replace"; readonly tab: string }
  | { readonly _tag: "NewSpace" };

// Where Layout.open puts a tab in the current Space, whose Panels come most recently focused first.
// into is the Panel whose + menu asked, if one did. reuse takes a tab of the same Feature, the active
// one of its Panel before the last one there, and beside starts from that tab's Panel when its caller
// is in none.
export const decide = (
  panels: readonly [PanelState, ...Array<PanelState>],
  request: Pick<OpenRequest, "feature" | "where" | "caller"> & {
    readonly identity: string;
    readonly into?: string | undefined;
  },
): Decision => {
  if (request.where === "space") return { _tag: "NewSpace" };
  const same = panels
    .flatMap((panel) => panel.tabs)
    .find((tab) => tab.identity === request.identity);
  if (same !== undefined) return { _tag: "Focus", tab: same.id };
  const [alike] = panels.flatMap((panel) => {
    const same = panel.tabs.filter((tab) => tab.feature === request.feature);
    const tab = same.find((each) => each.id === panel.active) ?? same.at(-1);
    return tab === undefined ? [] : [{ panel, tab: tab.id }];
  });
  const callerPanel = panels.find((panel) => panel.tabs.some((tab) => tab.id === request.caller));
  const beside = (start: PanelState): Decision => {
    const other = panels.find((panel) => panel !== start);
    if (other !== undefined) return { _tag: "Add", panel: other.id };
    return { _tag: start.tabs.length === 0 ? "Add" : "SplitRight", panel: start.id };
  };
  switch (request.where) {
    case "replace":
      return request.caller !== null && callerPanel !== undefined
        ? { _tag: "Replace", tab: request.caller }
        : { _tag: "Add", panel: panels[0].id };
    case "reuse":
      if (alike !== undefined) return { _tag: "Replace", tab: alike.tab };
      return callerPanel === undefined ? { _tag: "Add", panel: panels[0].id } : beside(callerPanel);
    case "beside":
      return beside(callerPanel ?? alike?.panel ?? panels[0]);
    case "tab":
      return { _tag: "Add", panel: request.into ?? panels[0].id };
  }
};
