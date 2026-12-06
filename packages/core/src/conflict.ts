import * as Effect from "effect/Effect";
import type { PluginId } from "@pico/plugin-api";
import type { OffReason } from "./plugin-statuses.ts";

export interface Conflict {
  readonly _tag: "Claim" | "Order";
  readonly plugins: ReadonlyArray<PluginId>;
  readonly reason: (plugin: PluginId) => OffReason;
  readonly defect: (kept: ReadonlyArray<PluginId>) => string;
}

export type Yields = (plugin: PluginId) => boolean;

const lasts = (conflict: Conflict, kept: ReadonlyArray<PluginId>): boolean => {
  switch (conflict._tag) {
    case "Claim":
      return kept.length > 1;
    case "Order":
      return kept.length === conflict.plugins.length;
  }
};

export const othersIn = (plugins: ReadonlyArray<PluginId>, plugin: PluginId) =>
  [...new Set(plugins)].filter((other) => other !== plugin);

export const turnedOff = (
  conflict: Conflict,
  yields: Yields,
): Effect.Effect<ReadonlyArray<readonly [PluginId, OffReason]>> => {
  const kept = conflict.plugins.filter((plugin) => !yields(plugin));
  return lasts(conflict, kept)
    ? Effect.die(new Error(conflict.defect(kept)))
    : Effect.succeed(
        [...new Set(conflict.plugins.filter(yields))].map(
          (plugin) => [plugin, conflict.reason(plugin)] as const,
        ),
      );
};

export const firstClaim = <N extends string>(
  claims: ReadonlyArray<readonly [name: N, owner: PluginId]>,
  yields: Yields,
  claimed: (name: N, owners: ReadonlyArray<PluginId>) => Conflict,
): Conflict | undefined => {
  const owners = new Map<N, ReadonlyArray<PluginId>>();
  for (const [name, owner] of claims) owners.set(name, [...(owners.get(name) ?? []), owner]);
  const forced = ([name, claimants]: readonly [N, ReadonlyArray<PluginId>]) =>
    `${claimants.every(yields) ? 1 : 0}${name}`;
  const [first] = [...owners]
    .filter(([, claimants]) => claimants.length > 1)
    .toSorted((a, b) => (forced(a) < forced(b) ? -1 : forced(a) > forced(b) ? 1 : 0));
  return first === undefined ? undefined : claimed(...first);
};
