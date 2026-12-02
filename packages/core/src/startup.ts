import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type { ActionName, PluginId } from "@pico/plugin-api";
import type { Registration } from "./action-call.ts";
import { hookOrder } from "./hook-order.ts";
import type { LoadFailed } from "./load-failed.ts";

export interface Startup {
  readonly setUp: <A, E, R>(
    plugin: PluginId,
    setup: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  readonly register: (registration: Registration) => Effect.Effect<void>;
  readonly finish: Effect.Effect<void, LoadFailed>;
  readonly abort: Effect.Effect<void>;
  readonly started: (
    caller: PluginId,
    action: ActionName,
  ) => Effect.Effect<ReadonlyArray<Registration>>;
}

export const startup: Effect.Effect<Startup> = Effect.gen(function* () {
  let setupFiber: number | undefined;
  const registrations: Registration[] = [];
  const started = yield* Deferred.make<ReadonlyArray<Registration>>();
  let latest: PluginId | undefined;
  const waits = (caller: PluginId, action: ActionName) =>
    Effect.logInfo(
      `${caller} called ${action} before startup finished, so it waits; the latest setup to start is ${latest}`,
    ).pipe(
      Effect.annotateLogs({ plugin: caller, action, setup: latest }),
      Effect.andThen(Deferred.await(started)),
    );
  return {
    setUp: (plugin, setup) =>
      Effect.flatMap(Effect.fiberId, (fiber) => {
        latest = plugin;
        setupFiber = fiber;
        return setup;
      }),
    register: (registration) =>
      Effect.suspend(() => {
        if (Deferred.isDoneUnsafe(started))
          return Effect.die(
            `${registration.owner} registered an action.call handler after startup finished; register hooks in setup`,
          );
        registrations.push(registration);
        return Effect.void;
      }),
    finish: Effect.flatMap(
      Effect.suspend(() => hookOrder(registrations)),
      (order) => Deferred.succeed(started, order),
    ),
    abort: Deferred.interrupt(started),
    started: (caller, action) =>
      Deferred.isDoneUnsafe(started)
        ? Deferred.await(started)
        : Effect.flatMap(Effect.fiberId, (fiber) =>
            fiber === setupFiber
              ? Effect.die(
                  `${caller} called ${action} during its setup; a call waits for startup to finish, and startup waits for this setup`,
                )
              : waits(caller, action),
          ),
  };
});
