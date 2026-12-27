import * as EffectContext from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as JsonSchema from "effect/JsonSchema";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import { ActionCall } from "./action-call.ts";
import type { ActionFailed, Call, CallId, Outcome } from "./call.ts";
import { Hook } from "./hooks.ts";
import { type ActionName, kernelName, PluginName } from "./names.ts";
import { Plugin } from "./plugin.ts";
import type { Uses } from "./uses.ts";

export const StartProblem = Schema.Struct({
  plugins: Schema.Array(PluginName),
  message: Schema.String,
});
export type StartProblem = typeof StartProblem.Type;

export const KernelApi = Plugin.api(kernelName, {
  hooks: {
    "action-call": Hook.define({
      description:
        "Runs before each action call and subscription, before the kernel decodes its input. The value is the call, which is frozen, and a decision that starts as Continue with the call's input. A handler returns Continue, with the same or a changed input, or Block with a message, which denies the call and runs no later handler. A handler that fails, writes to the call, runs past its timeout of 10 seconds unless it sets one, or returns a value this schema rejects denies the call too. The handlers of the plugin that makes the call do not run for it. A call a handler makes runs under the parent of the call it checks, or as a root when that call has none.",
      value: ActionCall,
      onFailure: "fail",
    }),
    "start-check": Hook.define({
      description:
        "Runs once, after every plugin's setup has returned and before pico/kernel/started, with every action and hook ready to call. The value is { problems: [] }. A handler returns the value with the problems it found added after the ones it received, and must keep the ones it received. If any problem is left after the last handler, the kernel refuses the start: no pico/kernel/started handler runs, every plugin that was set up is cleaned up, and the start fails with the problems. Report only a problem that no single plugin can be blamed for, such as two plugins that register the same tool name. A plugin that is broken itself fails its own setup, which turns off only that plugin. A problem names the plugins involved, and its message says on its own what is wrong and which plugins are involved, because it is printed as written, for a person and a model. A handler that fails or runs past its timeout of 10 seconds is skipped with a warning, and the problems found before it stay.",
      value: Schema.Struct({ problems: Schema.Array(StartProblem) }),
      onFailure: "skip",
    }),
    started: Hook.define({
      description:
        "Runs once, after every plugin's setup has returned and pico/kernel/start-check left no problem. A handler has the usual hook timeout of 10 seconds, so fork long work into the setup's scope.",
      value: Schema.Void,
      onFailure: "skip",
    }),
  },
});

export interface CatalogEntry {
  readonly name: ActionName;
  readonly plugin: PluginName;
  readonly description: string;
  readonly input: JsonSchema.JsonSchema;
  readonly stream: boolean;
}

interface CallByNameOptions {
  readonly id?: CallId;
  readonly under?: Call;
  readonly timeout?: Duration.Duration;
}

interface SubscribeByNameOptions {
  readonly under?: Call;
}

interface KernelShape {
  readonly call: (
    name: string,
    input: Schema.Json,
    options?: CallByNameOptions,
  ) => Effect.Effect<Outcome, never, Uses<typeof kernelName & PluginName>>;
  readonly subscribe: (
    name: string,
    input: Schema.Json,
    options?: SubscribeByNameOptions,
  ) => Effect.Effect<
    Stream.Stream<Schema.Json, ActionFailed>,
    ActionFailed,
    Uses<typeof kernelName & PluginName> | Scope.Scope
  >;
  readonly plugins: Effect.Effect<
    ReadonlyArray<PluginName>,
    never,
    Uses<typeof kernelName & PluginName>
  >;
  readonly catalog: Effect.Effect<
    ReadonlyArray<CatalogEntry>,
    never,
    Uses<typeof kernelName & PluginName>
  >;
}

// @effect-diagnostics-next-line leakingRequirements:off
export class Kernel extends EffectContext.Service<Kernel, KernelShape>()(
  "@usepico/kernel-api/Kernel",
) {
  static override readonly call = (name: string, input: Schema.Json, options?: CallByNameOptions) =>
    Kernel.use((kernel) => kernel.call(name, input, options));
  static readonly subscribe = (
    name: string,
    input: Schema.Json,
    options?: SubscribeByNameOptions,
  ) => Kernel.use((kernel) => kernel.subscribe(name, input, options));
  static readonly plugins = Kernel.use((kernel) => kernel.plugins);
  static readonly catalog = Kernel.use((kernel) => kernel.catalog);
}
