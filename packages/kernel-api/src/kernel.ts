import * as EffectContext from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as JsonSchema from "effect/JsonSchema";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { ActionKind } from "./action.ts";
import { ActionCall } from "./action-call.ts";
import type { ActionFailed, Call, Outcome } from "./call.ts";
import { Hook } from "./hooks.ts";
import { type ActionName, type CallId, kernelId, type KernelId, type PluginId } from "./ids.ts";
import { Plugin } from "./plugin.ts";
import type { Uses } from "./uses.ts";

export const KernelApi = Plugin.api(kernelId, {
  hooks: { "action-call": Hook.define(ActionCall), started: Hook.define(Schema.Void) },
});

export interface CatalogEntry {
  readonly name: ActionName;
  readonly plugin: PluginId;
  readonly kind: ActionKind;
  readonly description: string;
  readonly input: JsonSchema.JsonSchema;
  readonly stream: boolean;
  readonly render?: (output: Schema.Json) => string;
}

interface CallByNameOptions<E> {
  readonly id?: CallId;
  readonly under?: Call;
  readonly timeout?: Duration.Duration;
  readonly settled?: (outcome: Outcome) => Effect.Effect<void, E>;
}

interface SubscribeByNameOptions {
  readonly under?: Call;
}

interface KernelShape {
  readonly call: <E = never>(
    name: string,
    input: Schema.Json,
    options?: CallByNameOptions<E>,
  ) => Effect.Effect<Outcome, E>;
  readonly subscribe: (
    name: string,
    input: Schema.Json,
    options?: SubscribeByNameOptions,
  ) => Stream.Stream<Schema.Json, ActionFailed>;
  readonly catalog: Effect.Effect<ReadonlyArray<CatalogEntry>>;
}

type KernelNeeds = Kernel | Uses<KernelId>;
const needsKernelApi = <A, E>(
  effect: Effect.Effect<A, E, Kernel>,
): Effect.Effect<A, E, KernelNeeds> => effect;

export class Kernel extends EffectContext.Service<Kernel, KernelShape>()(
  "@pico/kernel-api/Kernel",
) {
  static override readonly call = <E = never>(
    name: string,
    input: Schema.Json,
    options?: CallByNameOptions<E>,
  ) => needsKernelApi(Kernel.use((kernel) => kernel.call(name, input, options)));
  static readonly subscribe = (
    name: string,
    input: Schema.Json,
    options?: SubscribeByNameOptions,
  ) =>
    Stream.unwrap(
      needsKernelApi(Kernel.useSync((kernel) => kernel.subscribe(name, input, options))),
    );
  static readonly catalog = needsKernelApi(Kernel.use((kernel) => kernel.catalog));
}
