import type { DockviewGroupPanel } from "dockview";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { NewTabRequest, PanelId, ShownTab } from "@usepico/ui/client";
import { newTabIn, type Plugin } from "@usepico/ui-page/front-end";
import { panelId } from "../open.ts";
import { groupIdOf, type Space } from "../space.ts";

export const makeNewTab = (
  send: (id: string, request: NewTabRequest, fallback: () => void) => boolean,
  tabsOf: (panel: PanelId) => ReadonlyArray<ShownTab>,
) => {
  let named: string | null = null;
  return {
    // Keeps the id the hook names over these plugins, and after each change of their handlers, so that a
    // click uses the handlers given last.
    follow: (plugins: ReadonlyArray<Plugin>) =>
      Stream.runForEach(newTabIn(plugins), (id) =>
        Effect.sync(() => {
          named = id;
        }),
      ),
    ask: (space: Space, group: DockviewGroupPanel, menu: () => void) => {
      const panel = panelId(space.id, groupIdOf(group));
      const request = { panel, tabs: tabsOf(panel) };
      if (named === null || !send(named, request, menu)) menu();
    },
  };
};
