import * as Effect from "effect/Effect";
import type { PluginName } from "@pico/kernel-api";
import type { OffReason } from "./plugin-statuses.ts";

export interface Conflict {
  readonly plugins: ReadonlyArray<PluginName>;
  readonly reason: (plugin: PluginName) => OffReason;
  readonly defect: string;
}

export type Yields = (plugin: PluginName) => boolean;

export const othersIn = (plugins: ReadonlyArray<PluginName>, plugin: PluginName) =>
  [...new Set(plugins)].filter((other) => other !== plugin);

export const turnedOff = (
  conflict: Conflict,
  yields: Yields,
): Effect.Effect<ReadonlyArray<readonly [PluginName, OffReason]>> => {
  const yielding = [...new Set(conflict.plugins.filter(yields))];
  return yielding.length === 0
    ? Effect.die(new Error(conflict.defect))
    : Effect.succeed(yielding.map((plugin) => [plugin, conflict.reason(plugin)] as const));
};
