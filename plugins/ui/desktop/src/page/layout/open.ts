import type { OpenRequest } from "@usepico/ui-page/front-end";
import { PanelId, type ShownTab } from "@usepico/ui/client";
import { identityOf } from "@usepico/ui-page/tab";
import * as Effect from "effect/Effect";
import { type GroupId, panelsOf, type Space, type TabId } from "./space.ts";

export { GroupId, TabId } from "./space.ts";

export interface PanelState {
  readonly id: GroupId;
  readonly active: TabId | undefined;
  readonly tabs: ReadonlyArray<{
    readonly id: TabId;
    readonly feature: string;
    readonly identity: string;
  }>;
}

export type Decision =
  | { readonly _tag: "Focus"; readonly tab: TabId }
  | { readonly _tag: "Add"; readonly panel: GroupId }
  | { readonly _tag: "SplitRight"; readonly panel: GroupId }
  | { readonly _tag: "Replace"; readonly tab: TabId }
  | { readonly _tag: "NewSpace" };

// The tabs of a Panel, the one reuse takes for their Feature before the others: the active one, then from
// the last to the first.
export const inOrder = <T extends { readonly id: TabId }>({
  active,
  tabs,
}: {
  readonly active: TabId | undefined;
  readonly tabs: ReadonlyArray<T>;
}): ReadonlyArray<T> => [
  ...tabs.filter((tab) => tab.id === active),
  ...tabs.filter((tab) => tab.id !== active).toReversed(),
];

// The tabs of the Panels as a plugin sees them, in that order.
export const shownIn = (
  panels: ReadonlyArray<{
    readonly active: TabId | undefined;
    readonly tabs: ReadonlyArray<{
      readonly id: TabId;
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
): TabId | null => {
  const open = panels.flatMap((panel) => panel.tabs);
  const called = open.find((tab) => tab.id === caller);
  if (called !== undefined) return called.id;
  return from === undefined ? null : (open.find((tab) => tab.identity === from)?.id ?? null);
};

// Where Layout.open puts a tab in the current Space, whose Panels come most recently focused first.
// into is the Panel whose + menu asked, if one did. reuse takes a tab of the same Feature, and
// beside starts from that tab's Panel when its caller is in none.
export const decide = (
  panels: readonly [PanelState, ...Array<PanelState>],
  request: Pick<OpenRequest, "feature" | "where"> & {
    readonly caller: TabId | null;
    readonly identity: string;
    readonly into?: GroupId | undefined;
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

// A Space as the choice of its place sees it. A group id is unique in its Space only, and a layout saved
// before ids were generated numbers the groups of every Space from 1, so a Panel is named across the
// window by its Space and its own id.
export interface SpaceState {
  readonly id: string;
  readonly panels: ReadonlyArray<PanelState>;
}

export const panelId = (space: string, panel: GroupId) => PanelId.make(`${space}/${panel}`);

// The id, within its Space, of the Panel that into names, or undefined when the Space has none such.
export const localPanel = (space: SpaceState, into: string | undefined): GroupId | undefined =>
  space.panels.find((panel) => panelId(space.id, panel.id) === into)?.id;

export const holdsPanel = (space: Space, into: string) =>
  localPanel({ id: space.id, panels: panelsOf(space) ?? [] }, into) !== undefined;

// The Space that carries out a request: for reveal, the Space that shows the tab already, else the one
// that into names, else the current one; for tab, the one that into names, else the current one; for the
// rest, the current one.
export const spaceFor = <S extends SpaceState>(
  spaces: ReadonlyArray<S>,
  here: S | undefined,
  request: Pick<OpenRequest, "where" | "into"> & { readonly identity: string },
): S | undefined => {
  const named = () => spaces.find((space) => localPanel(space, request.into) !== undefined);
  switch (request.where) {
    case "reveal": {
      const shows = (space: S) =>
        space.panels.some((panel) => panel.tabs.some((tab) => tab.identity === request.identity));
      return (here !== undefined && shows(here) ? here : spaces.find(shows)) ?? named() ?? here;
    }
    case "tab":
      return named() ?? here;
    default:
      return here;
  }
};

export const openRequest =
  <E, R>(
    spaces: () => ReadonlyArray<Space>,
    current: () => Space | undefined,
    switchTo: (space: Space) => void,
    open: (space: Space, request: OpenRequest) => Effect.Effect<void, E, R>,
  ) =>
  (request: OpenRequest) => {
    const states = spaces().map((space) => ({
      space,
      id: space.id,
      panels: panelsOf(space) ?? [],
    }));
    const here = states.find(({ space }) => space === current());
    const chosen = spaceFor(states, here, { ...request, identity: identityOf(request) });
    if (chosen === undefined) return Effect.void;
    if (request.where === "reveal" || chosen.space !== here?.space) switchTo(chosen.space);
    return open(chosen.space, request);
  };
