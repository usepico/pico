import * as Context from "effect/Context";
import * as Stream from "effect/Stream";
import { UiPlugin } from "@usepico/ui/client";
import { sidebarsOf, tabsOf } from "../../menu.ts";
import { nameOf } from "../../titles.ts";
import type { Plugin } from "../plugins.ts";

const contributionsOf = (
  plugins: ReadonlyArray<Plugin>,
  shell: ReadonlyArray<UiPlugin.Ready>,
): UiPlugin.Contributions => {
  const loaded = plugins.filter((plugin) => plugin._tag === "Loaded");
  return {
    handlers: loaded.flatMap(({ plugin, hooks }) =>
      hooks.map((handler) => ({ ...handler, plugin })),
    ),
    commands: [...shell, ...loaded.flatMap(({ commands }) => commands)],
    sidebars: sidebarsOf(plugins).map(({ feature }) => ({
      feature,
      title: nameOf(plugins, feature),
    })),
    tabs: tabsOf(plugins).map(({ feature }) => ({ feature, title: nameOf(plugins, feature) })),
  };
};

// What every plugin's layer reads of the window's plugins: their hook handlers, commands and sidebars,
// now and after each change.
export const loadedFrom = (
  plugins: Stream.Stream<ReadonlyArray<Plugin>>,
  shell: Stream.Stream<ReadonlyArray<UiPlugin.Ready>>,
) =>
  Context.make(UiPlugin.Loaded, {
    changes: Stream.zipLatest(plugins, shell).pipe(
      Stream.map(([list, commands]) => contributionsOf(list, commands)),
    ),
  });
