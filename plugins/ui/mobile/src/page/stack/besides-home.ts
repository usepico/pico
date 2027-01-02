import * as Feature from "effect/ui/Feature";
import type { Plugin } from "@usepico/ui-page/front-end";
import { start } from "./stack.ts";

// The plugins as the menu lists them on home: without home itself.
export const besidesHome = (plugins: ReadonlyArray<Plugin>): ReadonlyArray<Plugin> =>
  plugins.map((plugin) =>
    plugin._tag === "Broken"
      ? plugin
      : {
          ...plugin,
          tabs: plugin.tabs.filter(
            (feature) => feature[Feature.TypeId].name !== start[0].tab.feature,
          ),
        },
  );
