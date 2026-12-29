import type { ShownTab } from "@usepico/ui/client";
import type { OpenRequest } from "@usepico/ui-page/front-end";
import { identityOf, type Tab } from "@usepico/ui-page/tab";
import * as Effect from "effect/Effect";
import { panelsOf, type Space } from "./space.ts";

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

// The tabs of a Panel, the one reuse takes for their Feature before the others: the active one, then from
// the last to the first.
export const inOrder = <T extends { readonly id: string }>({
  active,
  tabs,
}: {
  readonly active: string | undefined;
  readonly tabs: ReadonlyArray<T>;
}): ReadonlyArray<T> => [
  ...tabs.filter((tab) => tab.id === active),
  ...tabs.filter((tab) => tab.id !== active).toReversed(),
];

// The tabs of the Panels as a plugin sees them, in that order.
export const shownIn = (
  panels: ReadonlyArray<{
    readonly active: string | undefined;
    readonly tabs: ReadonlyArray<{
      readonly id: string;
      readonly feature: string;
      readonly props: ShownTab["props"];
    }>;
  }>,
): ReadonlyArray<ShownTab> =>
  panels.flatMap(inOrder).map(({ feature, props }) => ({ feature, props }));

// The tab a request starts from: its caller when that is an open tab, or else the open tab a command or a
// bar's component named by its identity, which then counts as the caller.
export const callerOf = (
  panels: readonly [PanelState, ...Array<PanelState>],
  caller: string | null,
  from: string | undefined,
): string | null => {
  const open = panels.flatMap((panel) => panel.tabs);
  if (open.some((tab) => tab.id === caller)) return caller;
  return from === undefined ? null : (open.find((tab) => tab.identity === from)?.id ?? null);
};

// Where Layout.open puts a tab in the current Space, whose Panels come most recently focused first.
// into is the Panel whose + menu asked, if one did. reuse takes a tab of the same Feature, and
// beside starts from that tab's Panel when its caller is in none.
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
    const tab = inOrder(panel).find((each) => each.feature === request.feature);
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
    case "reveal":
      return { _tag: "Add", panel: request.into ?? panels[0].id };
  }
};

const spaceShowing = (spaces: ReadonlyArray<Space>, here: Space | undefined, tab: Tab) => {
  const shows = (space: Space) =>
    panelsOf(space)?.some((panel) =>
      panel.tabs.some((each) => each.identity === identityOf(tab)),
    ) === true;
  return here !== undefined && shows(here) ? here : (spaces.find(shows) ?? here);
};

export const openRequest =
  <E, R>(
    spaces: () => ReadonlyArray<Space>,
    current: () => Space | undefined,
    open: (space: Space, request: OpenRequest) => Effect.Effect<void, E, R>,
  ) =>
  (request: OpenRequest) => {
    const space =
      request.where === "reveal" ? spaceShowing(spaces(), current(), request) : current();
    return space === undefined ? Effect.void : open(space, request);
  };
