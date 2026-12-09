import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { AnyAction, PluginName, SetupServices, Uses } from "@pico/kernel-api";

export interface Definition {
  readonly api: {
    readonly name: PluginName;
    readonly actions: { readonly [key: string]: AnyAction };
  };
  readonly requires: ReadonlyArray<{ readonly name: PluginName }>;
  readonly setup: (
    settings: never,
  ) => Effect.Effect<unknown, unknown, SetupServices | Scope.Scope | Uses<string>>;
}

export interface Enabled {
  readonly definition: Definition;
  readonly settings: unknown;
  readonly yields: boolean;
  readonly dataDir: string;
}
