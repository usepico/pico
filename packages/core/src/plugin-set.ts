import * as Effect from "effect/Effect";
import type { ActionName, PluginId } from "@pico/plugin-api";
import { type Conflict, firstClaim, othersIn, turnedOff } from "./conflict.ts";
import type { Plugin } from "./plugin.ts";
import type { OffReason } from "./plugin-statuses.ts";
import { topoSort } from "./topo-sort.ts";

export const byId = (a: { readonly id: PluginId }, b: { readonly id: PluginId }): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

const duplicateAction = (action: ActionName, owners: ReadonlyArray<PluginId>): Conflict => ({
  _tag: "Claim",
  plugins: owners,
  reason: (plugin) => ({ _tag: "DuplicateAction", action, plugins: othersIn(owners, plugin) }),
  defect: ([first, second]) => `${action} is defined by both ${first} and ${second}`,
});

const requiresCycle = (cycle: ReadonlyArray<PluginId>): Conflict => ({
  _tag: "Order",
  plugins: cycle,
  reason: (plugin) => {
    const at = cycle.indexOf(plugin);
    return { _tag: "RequiresCycle", plugins: [...cycle.slice(at + 1), ...cycle.slice(0, at)] };
  },
  defect: () => `requires form a cycle: ${[...cycle, cycle[0]].join(" requires ")}`,
});

export const setupOrder = (
  plugins: ReadonlyArray<Plugin>,
): Effect.Effect<{
  readonly order: ReadonlyArray<Plugin>;
  readonly off: ReadonlyMap<PluginId, OffReason>;
}> =>
  Effect.gen(function* () {
    const ids = new Set<PluginId>();
    for (const { id } of plugins) {
      if (ids.has(id)) return yield* Effect.die(new Error(`${id} is enabled twice`));
      ids.add(id);
    }
    const yields = (id: PluginId) => plugins.some((plugin) => plugin.id === id && plugin.yields);
    const off = new Map<PluginId, OffReason>();
    const settle = (conflict: Conflict) =>
      Effect.map(turnedOff(conflict, yields), (turned) => {
        for (const [id, reason] of turned) off.set(id, reason);
      });
    while (true) {
      const left = plugins.filter(({ id }) => !off.has(id));
      const claim = firstClaim(
        left.flatMap(({ id, actions }) => actions.map(({ name }) => [name, id] as const)),
        yields,
        duplicateAction,
      );
      if (claim !== undefined) {
        yield* settle(claim);
        continue;
      }
      const sorted = left.toSorted(byId);
      const result = topoSort(sorted, (plugin) =>
        sorted.filter((other) => plugin.requires.includes(other.id)),
      );
      if (result._tag === "Sorted") return { order: result.order, off };
      yield* settle(requiresCycle(result.cycle.map(({ id }) => id)));
    }
  });
