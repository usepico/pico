import * as Effect from "effect/Effect";
import type { ActionName, PluginId } from "@pico/plugin-api";
import {
  DuplicateAction,
  DuplicatePlugin,
  LoadFailed,
  MissingRequirement,
  RequiresCycle,
} from "./load-failed.ts";
import type { Plugin } from "./plugin.ts";
import { topoSort } from "./topo-sort.ts";

export const byId = (a: { readonly id: PluginId }, b: { readonly id: PluginId }): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export const setupOrder = (
  plugins: ReadonlyArray<Plugin>,
): Effect.Effect<ReadonlyArray<Plugin>, LoadFailed> =>
  Effect.gen(function* () {
    const ids = new Set<PluginId>();
    for (const { id } of plugins) {
      if (ids.has(id))
        return yield* new LoadFailed({ reason: new DuplicatePlugin({ plugin: id }) });
      ids.add(id);
    }
    const owners = new Map<ActionName, PluginId>();
    for (const plugin of plugins)
      for (const { name } of plugin.actions) {
        const owner = owners.get(name);
        if (owner !== undefined)
          return yield* new LoadFailed({
            reason: new DuplicateAction({ action: name, plugins: [owner, plugin.id] }),
          });
        owners.set(name, plugin.id);
      }
    const sorted = plugins.toSorted(byId);
    for (const plugin of sorted) {
      const missing = plugin.requires.find((id) => !ids.has(id));
      if (missing !== undefined)
        return yield* new LoadFailed({
          reason: new MissingRequirement({ plugin: plugin.id, requires: missing }),
        });
    }
    const result = topoSort(sorted, (plugin) =>
      sorted.filter((other) => plugin.requires.includes(other.id)),
    );
    if (result._tag === "Cycle")
      return yield* new LoadFailed({
        reason: new RequiresCycle({ plugins: result.cycle.map((plugin) => plugin.id) }),
      });
    return result.order;
  });
