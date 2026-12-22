import * as Context from "effect/Context";
import * as Stream from "effect/Stream";
import { UiPlugin } from "@usepico/ui/client";
import type { Plugin } from "./plugins.ts";

const contributionsOf = (plugins: ReadonlyArray<Plugin>): UiPlugin.Contributions => {
  const loaded = plugins.filter((plugin) => plugin._tag === "Loaded");
  return {
    features: new Set(loaded.flatMap(({ features }) => features)),
    handlers: loaded.flatMap(({ plugin, hooks }) =>
      hooks.map((handler) => ({ ...handler, plugin })),
    ),
  };
};

// What every plugin's layer reads of the window's plugins: the Features they provide and their
// hook handlers, now and after each change.
export const loadedFrom = (plugins: Stream.Stream<ReadonlyArray<Plugin>>) =>
  Context.make(UiPlugin.Loaded, { changes: Stream.map(plugins, contributionsOf) });
