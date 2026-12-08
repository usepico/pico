import * as EffectContext from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as JsonSchema from "effect/JsonSchema";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { ActionKind } from "./action.ts";
import type { ActionFailed, Call, Outcome } from "./call.ts";
import type { ActionName, CallId, PluginId } from "./ids.ts";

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

export class Kernel extends EffectContext.Service<Kernel, KernelShape>()(
  "@pico/kernel-api/Kernel",
) {
  static override readonly call = <E = never>(
    name: string,
    input: Schema.Json,
    options?: CallByNameOptions<E>,
  ) => Kernel.use((kernel) => kernel.call(name, input, options));
  static readonly subscribe = (
    name: string,
    input: Schema.Json,
    options?: SubscribeByNameOptions,
  ) => Stream.unwrap(Kernel.useSync((kernel) => kernel.subscribe(name, input, options)));
  static readonly catalog = Kernel.use((kernel) => kernel.catalog);
}
