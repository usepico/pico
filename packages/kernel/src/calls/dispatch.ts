import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type {
  ActionFailed,
  ActionName,
  Call,
  CallId,
  CatalogEntry,
  Outcome,
  PluginName,
} from "@usepico/kernel-api";
import type * as Duration from "effect/Duration";
import type { Registered } from "./action-table.ts";
import { admit, type CheckCall } from "./admission.ts";
import type { CallRegistry } from "./call-registry.ts";
import type { Caller } from "./caller.ts";
import { catalogOf } from "./catalog.ts";
import { failedFor } from "../failure.ts";
import { runCall, unexpected } from "./run-call.ts";
import { subscription } from "./subscription.ts";

interface CallOptions {
  readonly id?: CallId | undefined;
  readonly under?: Call | undefined;
  readonly timeout?: Duration.Duration | undefined;
}

export interface Dispatch {
  readonly call: (
    caller: Caller,
    name: string,
    input: unknown,
    options?: CallOptions,
  ) => Effect.Effect<Outcome>;
  readonly subscribe: (
    caller: Caller,
    name: string,
    input: unknown,
    options?: { readonly under?: Call | undefined },
  ) => Effect.Effect<Stream.Stream<Schema.Json, ActionFailed>, ActionFailed, Scope.Scope>;
  readonly plugins: Effect.Effect<ReadonlyArray<PluginName>>;
  readonly catalog: Effect.Effect<ReadonlyArray<CatalogEntry>>;
  readonly isOn: (plugin: PluginName) => boolean;
}

export const dispatcher = (
  actions: ReadonlyMap<ActionName, Registered>,
  registry: CallRegistry,
  checkCall: CheckCall,
  isOn: (plugin: PluginName) => boolean,
  plugins: () => ReadonlyArray<PluginName>,
): Dispatch => ({
  call: (caller, name, input, options = {}) =>
    Effect.uninterruptible(
      admit(actions, registry, checkCall, caller, {
        name,
        input,
        under: options.under,
        id: options.id,
        mode: "call",
      }).pipe(
        Effect.flatMap((admission) =>
          Effect.onError(runCall(registry, admission, options.timeout), () =>
            registry.abandon(admission),
          ),
        ),
        Effect.catch(Effect.succeed),
        Effect.catchDefect((defect) => unexpected(name, Cause.die(defect))),
      ),
    ),
  subscribe: (caller, name, input, options = {}) =>
    Effect.uninterruptible(
      admit(actions, registry, checkCall, caller, {
        name,
        input,
        under: options.under,
        id: undefined,
        mode: "subscribe",
      }).pipe(
        Effect.flatMap((admission) => subscription(registry, admission)),
        Effect.catchDefect((defect) =>
          Effect.flatMap(unexpected(name, Cause.die(defect)), Effect.fail),
        ),
        Effect.catch((failed) =>
          failed.code === "interrupted"
            ? Effect.succeed(Stream.empty)
            : Effect.fail(failedFor[failed.code](failed.message)),
        ),
      ),
    ),
  plugins: Effect.sync(plugins),
  catalog: Effect.sync(() => catalogOf(actions.values())),
  isOn,
});
