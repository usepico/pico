import * as Effect from "effect/Effect";
import { KernelApi, type PluginName } from "@pico/kernel-api";
import { type Conflict, turnedOff } from "./conflict.ts";
import type { Plugin } from "./plugin.ts";
import type { OffReason } from "./plugin-statuses.ts";
import { topoSort } from "./topo-sort.ts";

const byName = (a: Plugin, b: Plugin): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

const requiresCycle = (cycle: ReadonlyArray<PluginName>): Conflict => ({
  plugins: cycle,
  reason: (plugin) => {
    const at = cycle.indexOf(plugin);
    return { _tag: "RequiresCycle", plugins: [...cycle.slice(at + 1), ...cycle.slice(0, at)] };
  },
  defect: `requires form a cycle: ${[...cycle, cycle[0]].join(" requires ")}`,
});

const duplicateNames = (plugins: ReadonlyArray<Plugin>): Map<Plugin, OffReason> => {
  const counts = new Map<PluginName, number>();
  for (const { name } of plugins) counts.set(name, (counts.get(name) ?? 0) + 1);
  return new Map(
    plugins
      .filter(({ name }) => name === KernelApi.name || (counts.get(name) ?? 0) > 1)
      .map((plugin) => [plugin, { _tag: "DuplicateName", name: plugin.name }] as const),
  );
};

export const setupOrder = (
  plugins: ReadonlyArray<Plugin>,
): Effect.Effect<{
  readonly order: ReadonlyArray<Plugin>;
  readonly off: ReadonlyMap<Plugin, OffReason>;
}> =>
  Effect.gen(function* () {
    const off = duplicateNames(plugins);
    while (true) {
      const left = new Map(
        plugins
          .filter((plugin) => !off.has(plugin))
          .toSorted(byName)
          .map((plugin) => [plugin.name, plugin] as const),
      );
      const sorted = [...left.values()];
      const result = topoSort(sorted, (plugin) =>
        sorted.filter((other) => plugin.requires.includes(other.name)),
      );
      if (result._tag === "Sorted") return { order: result.order, off };
      const conflict = requiresCycle(result.cycle.map(({ name }) => name));
      for (const [name, reason] of yield* turnedOff(
        conflict,
        (name) => left.get(name)?.yields === true,
      ))
        for (const plugin of sorted) if (plugin.name === name) off.set(plugin, reason);
    }
  });
