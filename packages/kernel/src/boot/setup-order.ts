import { KernelApi, type PluginName } from "@usepico/kernel-api";
import type { Plugin } from "./plugin.ts";
import type { OffReason } from "./plugin-statuses.ts";
import { shortestCycle, topoSort } from "./topo-sort.ts";

const byName = (a: Plugin, b: Plugin): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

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
): {
  readonly order: ReadonlyArray<Plugin>;
  readonly off: ReadonlyMap<Plugin, OffReason>;
} => {
  const off = duplicateNames(plugins);
  const left = plugins.filter((plugin) => !off.has(plugin)).toSorted(byName);
  const required = (plugin: Plugin) => left.filter((other) => plugin.requires.includes(other.name));
  for (const plugin of left) {
    const cycle = shortestCycle(plugin, required);
    if (cycle !== undefined)
      off.set(plugin, { _tag: "RequiresCycle", plugins: cycle.map(({ name }) => name) });
  }
  return { order: topoSort(left, required).order, off };
};
