import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { PluginName, SetupServices } from "@pico/kernel-api";
import type { Enabled } from "./enabled.ts";

export interface Plugin {
  readonly index: number;
  readonly name: PluginName;
  readonly requires: ReadonlyArray<PluginName>;
  readonly yields: boolean;
  readonly entry: Enabled;
  readonly setup: Effect.Effect<unknown, unknown, SetupServices | Scope.Scope>;
}

export const enter = (entry: Enabled, index: number): Plugin => ({
  index,
  name: entry.definition.api.name,
  requires: entry.definition.requires.map(({ name }) => name),
  yields: entry.yields,
  entry,
  // The host decoded the settings with the plugin's own schema, and Uses is a compile-time marker
  // that no context provides.
  setup: Effect.suspend(() => entry.definition.setup(entry.settings as never)) as Effect.Effect<
    unknown,
    unknown,
    SetupServices | Scope.Scope
  >,
});
