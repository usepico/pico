import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type {
  AnyAction,
  HookDef,
  Paths,
  PluginName,
  SetupServices,
  Uses,
} from "@usepico/kernel-api";

export interface Definition {
  readonly api: {
    readonly name: PluginName;
    readonly actions: { readonly [key: string]: AnyAction };
    readonly hooks: { readonly [key: string]: HookDef<unknown> };
  };
  readonly requires: ReadonlyArray<{ readonly name: PluginName }>;
  // @effect-diagnostics-next-line lazyEffect:off
  readonly setup: () => Effect.Effect<unknown, unknown, SetupServices | Scope.Scope | Uses<string>>;
}

export interface Enabled {
  readonly definition: Definition;
  readonly paths: Context.Service.Shape<typeof Paths>;
}

export interface Plugin {
  readonly index: number;
  readonly name: PluginName;
  readonly requires: ReadonlyArray<PluginName>;
  readonly hooks: Definition["api"]["hooks"];
  readonly entry: Enabled;
  readonly setup: Effect.Effect<unknown, unknown, SetupServices | Scope.Scope>;
}

export const enter = (entry: Enabled, index: number): Plugin => ({
  index,
  name: entry.definition.api.name,
  requires: entry.definition.requires.map(({ name }) => name),
  hooks: entry.definition.api.hooks,
  entry,
  // Uses is a compile-time marker that no context provides.
  setup: Effect.suspend(() => entry.definition.setup()) as Effect.Effect<
    unknown,
    unknown,
    SetupServices | Scope.Scope
  >,
});
