import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { Plugin } from "@usepico/ui-page/front-end";
import { type makeMenu, offersOf } from "@usepico/ui-page/menu";
import type { TabRoots } from "@usepico/ui-page/roots";
import type { makeTabTitles } from "@usepico/ui-page/titles";
import type { makeBarSlot } from "./bar.ts";
import type { makeSidebarControls } from "./sidebar/sidebar-controls.ts";

// Hands each list of plugins to what shows them: the sidebars, the + menu, the tab titles, the tabs and the
// bar, and the openers of the + menu again after each change.
export const followPluginLists = ({
  lists,
  sidebars,
  menu,
  titles,
  roots,
  barSlot,
}: {
  readonly lists: Stream.Stream<ReadonlyArray<Plugin>>;
  readonly sidebars: ReturnType<typeof makeSidebarControls>;
  readonly menu: ReturnType<typeof makeMenu>;
  readonly titles: Effect.Success<ReturnType<typeof makeTabTitles>>;
  readonly roots: TabRoots;
  readonly barSlot: ReturnType<typeof makeBarSlot>;
}) => {
  // Each list reaches the tabs ahead of the openers. Behind them, a tab would show for a moment what is left
  // of the last list, and then be built again.
  const shown = Stream.tap(lists, (plugins) =>
    Effect.andThen(
      Effect.sync(() => {
        sidebars.offer(plugins);
        menu.update({ plugins, openers: [] });
        titles.showPlugins(plugins);
      }),
      Effect.andThen(roots.showPlugins(plugins), barSlot.show(plugins)),
    ),
  );
  return Effect.forkScoped(
    Stream.runForEach(offersOf(shown), (offer) => Effect.sync(() => menu.update(offer))),
  );
};
