import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  ActionFailed,
  type ActionName,
  type Call,
  type CallId,
  type CatalogEntry,
  Denied,
  Invalid,
  type Outcome,
  type PluginName,
} from "@pico/kernel-api";
import type * as Duration from "effect/Duration";
import type { Registered } from "./action-table.ts";
import { admit, type CheckCall } from "./admission.ts";
import type { CallRegistry } from "./call-registry.ts";
import type { Caller } from "./caller.ts";
import { catalogOf } from "./catalog.ts";
import { runCall, unexpected } from "./run-call.ts";
import { subscription } from "./subscription.ts";

export interface CallOptions {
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
  ) => Stream.Stream<Schema.Json, ActionFailed>;
  readonly catalog: Effect.Effect<ReadonlyArray<CatalogEntry>>;
  readonly isOn: (plugin: PluginName) => boolean;
}

export const dispatcher = (
  actions: ReadonlyMap<ActionName, Registered>,
  registry: CallRegistry,
  checkCall: CheckCall,
  isOn: (plugin: PluginName) => boolean,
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
    Stream.unwrap(
      Effect.uninterruptible(
        admit(actions, registry, checkCall, caller, {
          name,
          input,
          under: options.under,
          id: undefined,
          mode: "subscribe",
        }).pipe(
          Effect.flatMap((admission) => subscription(registry, admission)),
          Effect.catch(({ code, message }) =>
            Effect.succeed(
              code === "interrupted"
                ? Stream.empty
                : Stream.fail(
                    new ActionFailed({
                      reason:
                        code === "denied" ? new Denied({ message }) : new Invalid({ message }),
                    }),
                  ),
            ),
          ),
          Effect.catchDefect((defect) =>
            Effect.map(unexpected(name, Cause.die(defect)), ({ message }) =>
              Stream.fail(ActionFailed.failed(message)),
            ),
          ),
        ),
      ),
    ),
  catalog: Effect.sync(() => catalogOf(actions.values())),
  isOn,
});
