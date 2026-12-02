import * as Effect from "effect/Effect";
import type { ActionName, PluginId } from "@pico/plugin-api";
import type { Registration } from "./action-call.ts";
import { hookOrder } from "./hook-order.ts";
import type { LoadFailed } from "./load-failed.ts";

export interface Startup {
  readonly register: (registration: Registration) => Effect.Effect<void>;
  readonly finish: (on: (plugin: PluginId) => boolean) => Effect.Effect<void, LoadFailed>;
  readonly handlers: (
    caller: PluginId,
    action: ActionName,
  ) => Effect.Effect<ReadonlyArray<Registration>>;
}

export const startup = (): Startup => {
  const registrations: Registration[] = [];
  let order: ReadonlyArray<Registration> | undefined;
  return {
    register: (registration) =>
      Effect.suspend(() => {
        if (order !== undefined)
          return Effect.die(
            `${registration.owner} registered an action.call handler after startup finished; register hooks in setup`,
          );
        registrations.push(registration);
        return Effect.void;
      }),
    finish: (on) =>
      Effect.map(
        Effect.suspend(() => hookOrder(registrations.splice(0).filter(({ owner }) => on(owner)))),
        (ordered) => {
          order = ordered;
        },
      ),
    handlers: (caller, action) =>
      Effect.suspend(() =>
        order === undefined
          ? Effect.die(`${caller} called ${action} before startup finished`)
          : Effect.succeed(order),
      ),
  };
};
