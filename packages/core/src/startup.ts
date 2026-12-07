import * as Effect from "effect/Effect";
import type { ActionName, PluginId } from "@pico/plugin-api";
import type { Registration } from "./action-call.ts";
import type { ContextRegistration } from "./context-hooks.ts";
import type { Conflict, Yields } from "./conflict.ts";
import { hookOrder } from "./hook-order.ts";
import { type ProviderRegistration, providersByName } from "./providers.ts";

export interface Started {
  readonly actionCall: ReadonlyArray<Registration>;
  readonly context: ReadonlyArray<ContextRegistration>;
  readonly providers: ReadonlyMap<string, ProviderRegistration>;
}

export interface Startup {
  readonly register: {
    readonly actionCall: (registration: Registration) => Effect.Effect<void>;
    readonly context: (registration: ContextRegistration) => Effect.Effect<void>;
    readonly provider: (registration: ProviderRegistration) => Effect.Effect<void>;
  };
  readonly finish: (
    on: (plugin: PluginId) => boolean,
    yields: Yields,
  ) => Effect.Effect<void, Conflict>;
  readonly handlers: (
    caller: PluginId,
    action: ActionName,
  ) => Effect.Effect<ReadonlyArray<Registration>>;
  readonly started: Effect.Effect<Started>;
}

export const startup = (): Startup => {
  const collected = {
    actionCall: Array<Registration>(),
    context: Array<ContextRegistration>(),
    providers: Array<ProviderRegistration>(),
  };
  let started: Started | undefined;
  const collect = (owner: PluginId, what: string, where: string, add: () => void) =>
    Effect.suspend(() => {
      if (started !== undefined)
        return Effect.die(
          `${owner} registered ${what} after startup finished; register ${where} in setup`,
        );
      add();
      return Effect.void;
    });
  return {
    register: {
      actionCall: (registration) =>
        collect(registration.owner, "an action.call handler", "hooks", () =>
          collected.actionCall.push(registration),
        ),
      context: (registration) =>
        collect(registration.owner, "a context hook", "hooks", () =>
          collected.context.push(registration),
        ),
      provider: (registration) =>
        collect(registration.owner, `the provider ${registration.name}`, "providers", () =>
          collected.providers.push(registration),
        ),
    },
    finish: (on, yields) =>
      Effect.gen(function* () {
        const kept = <R extends { readonly owner: PluginId }>(registrations: Array<R>) =>
          registrations.filter(({ owner }) => on(owner));
        started = {
          actionCall: yield* hookOrder("action.call", kept(collected.actionCall)),
          context: yield* hookOrder("context", kept(collected.context)),
          providers: yield* providersByName(kept(collected.providers), yields),
        };
        collected.actionCall.splice(0);
        collected.context.splice(0);
        collected.providers.splice(0);
      }),
    handlers: (caller, action) =>
      Effect.suspend(() =>
        started === undefined
          ? Effect.die(`${caller} called ${action} before startup finished`)
          : Effect.succeed(started.actionCall),
      ),
    started: Effect.suspend(() =>
      started === undefined
        ? Effect.die("a session woke before startup finished")
        : Effect.succeed(started),
    ),
  };
};
