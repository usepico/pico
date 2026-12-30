import type { DockviewGroupPanel } from "dockview";
import * as Effect from "effect/Effect";
import type { NewTabRequest, PanelId, ShownTab } from "@usepico/ui/client";
import { newTabIn, type Plugin } from "@usepico/ui-page/front-end";
import { panelId } from "../open.ts";
import type { Space } from "../space.ts";

export const makeNewTab = (
  send: (id: string, request: NewTabRequest) => boolean,
  tabsOf: (panel: PanelId) => ReadonlyArray<ShownTab>,
) => {
  let named: string | null = null;
  return {
    offer: (plugins: ReadonlyArray<Plugin>) =>
      Effect.map(newTabIn(plugins), (id) => {
        named = id;
      }),
    ask: (space: Space, group: DockviewGroupPanel, menu: () => void) => {
      const { left, top, width, height } = group.element.getBoundingClientRect();
      const panel = panelId(space.id, group.id);
      const request = { panel, tabs: tabsOf(panel), at: { left, top, width, height } };
      if (named === null || !send(named, request)) menu();
    },
  };
};
