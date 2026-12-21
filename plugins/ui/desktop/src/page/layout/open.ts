import type { Tab } from "../service/layout-store.ts";
import type { OpenRequest } from "../service/layout.ts";

const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, item]) => [key, canonical(item)]),
        )
      : value;

// Two tabs are the same tab when they show the same Feature with the same props.
export const identityOf = (tab: Tab) => JSON.stringify([tab.feature, canonical(tab.props)]);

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
