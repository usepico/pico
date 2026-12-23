import type { OpenRequest } from "@usepico/ui-page/front-end";

export interface PanelState {
  readonly id: string;
  readonly tabs: ReadonlyArray<{ readonly id: string; readonly identity: string }>;
}

export type Decision =
  | { readonly _tag: "Focus"; readonly tab: string }
  | { readonly _tag: "Add"; readonly panel: string }
  | { readonly _tag: "SplitRight"; readonly panel: string }
  | { readonly _tag: "Replace"; readonly tab: string }
  | { readonly _tag: "NewSpace" };

// Where Layout.open puts a tab in the current Space, whose Panels come most recently focused first.
// into is the Panel whose + menu asked, if one did.
export const decide = (
  panels: readonly [PanelState, ...Array<PanelState>],
  request: Pick<OpenRequest, "where" | "caller"> & {
    readonly identity: string;
    readonly into?: string | undefined;
  },
): Decision => {
  if (request.where === "space") return { _tag: "NewSpace" };
  const same = panels
    .flatMap((panel) => panel.tabs)
    .find((tab) => tab.identity === request.identity);
  if (same !== undefined) return { _tag: "Focus", tab: same.id };
  const callerPanel = panels.find((panel) => panel.tabs.some((tab) => tab.id === request.caller));
  switch (request.where) {
    case "replace":
      return request.caller !== null && callerPanel !== undefined
        ? { _tag: "Replace", tab: request.caller }
        : { _tag: "Add", panel: panels[0].id };
    case "beside": {
      const other = panels.find((panel) => panel !== callerPanel);
      return other === undefined
        ? { _tag: "SplitRight", panel: panels[0].id }
        : { _tag: "Add", panel: other.id };
    }
    case "tab":
      return { _tag: "Add", panel: request.into ?? panels[0].id };
  }
};
