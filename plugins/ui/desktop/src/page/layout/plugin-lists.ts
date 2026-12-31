import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { type Plugin, ShellOpeners } from "@usepico/ui-page/front-end";
import { type makeMenu, offersOf } from "@usepico/ui-page/menu";
import type { TabRoots } from "@usepico/ui-page/roots";
import type { makeTabTitles } from "@usepico/ui-page/titles";
import type { makeBarSlot } from "./bar.ts";
import type { makePresets } from "./presets/presets.ts";
import type { makeSidebarControls } from "./sidebar/sidebar-controls.ts";

// Hands each list of plugins to what shows them: the sidebars, the + menu, the tab titles, the tabs and the
// bar and the layouts to start from, and the openers of the + menu again after each change, which it also
// hands on, ready to run for a Panel, to the plugins that read them.
export const followPluginLists = ({
  lists,
  sidebars,
  menu,
  titles,
  roots,
  barSlot,
  presets,
}: {
  readonly lists: Stream.Stream<ReadonlyArray<Plugin>>;
  readonly sidebars: ReturnType<typeof makeSidebarControls>;
  readonly menu: ReturnType<typeof makeMenu>;
  readonly titles: Effect.Success<ReturnType<typeof makeTabTitles>>;
  readonly roots: TabRoots;
  readonly barSlot: ReturnType<typeof makeBarSlot>;
  readonly presets: ReturnType<typeof makePresets>;
}) =>
  Effect.gen(function* () {
    const shellOpeners = yield* ShellOpeners;
    // Follows the hooks that name an id over the last list alone, which a new list takes the place of.
    const following = yield* FiberHandle.make();
    // Each list reaches the tabs ahead of the openers. Behind them, a tab would show for a moment what is left
    // of the last list, and then be built again.
    const shown = Stream.tap(lists, (plugins) =>
      Effect.andThen(
        Effect.sync(() => {
          sidebars.offer(plugins);
          menu.update({ plugins, openers: [] });
          titles.showPlugins(plugins);
          presets.offer(plugins);
        }),
        Effect.andThen(
          Effect.andThen(roots.showPlugins(plugins), barSlot.show(plugins)),
          FiberHandle.run(
            following,
            Effect.all([presets.followNewTab(plugins), presets.followFirstOpen(plugins)], {
              concurrency: "unbounded",
              discard: true,
            }),
            { startImmediately: true },
          ),
        ),
      ),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(offersOf(shown), (offer) =>
        Effect.andThen(
          Effect.sync(() => {
            menu.update(offer);
            presets.offerOpeners(offer.openers);
          }),
          SubscriptionRef.set(shellOpeners, presets.readyOpeners(offer.openers)),
        ),
      ),
    );
  });
