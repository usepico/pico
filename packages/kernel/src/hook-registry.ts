import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { HandlerOptions, Hooks, PluginData, PluginName } from "@pico/kernel-api";
import type { Conflict } from "./conflict.ts";
import { hookOrder } from "./hook-order.ts";

export interface Registration {
  readonly owner: PluginName;
  readonly hook: string;
  readonly handler: (value: unknown) => Effect.Effect<unknown, unknown, PluginData | Hooks>;
  readonly options: HandlerOptions;
  readonly services: Context.Context<PluginData | Hooks>;
}

export interface HookRegistry {
  readonly open: (owner: PluginName) => Effect.Effect<void>;
  readonly close: (owner: PluginName) => Effect.Effect<void>;
  readonly register: (registration: Registration) => Effect.Effect<void>;
  readonly order: (on: (plugin: PluginName) => boolean) => Effect.Effect<void, Conflict>;
  readonly handlers: (hook: string) => ReadonlyArray<Registration>;
}

export const hookRegistry = (): HookRegistry => {
  const open = new Set<PluginName>();
  const registered: Array<Registration> = [];
  let ordered = new Map<string, ReadonlyArray<Registration>>();
  return {
    open: (owner) => Effect.sync(() => open.add(owner)),
    close: (owner) => Effect.sync(() => open.delete(owner)),
    register: (registration) =>
      Effect.suspend(() => {
        if (!open.has(registration.owner))
          return Effect.die(
            new Error(
              `${registration.owner} registered a ${registration.hook} handler outside its setup; register hook handlers in setup`,
            ),
          );
        registered.push(registration);
        return Effect.void;
      }),
    order: (on) =>
      Effect.gen(function* () {
        const kept = registered.filter(({ owner }) => on(owner));
        const hooks = [...new Set(kept.map(({ hook }) => hook))].toSorted();
        const next = new Map<string, ReadonlyArray<Registration>>();
        for (const hook of hooks)
          next.set(
            hook,
            yield* hookOrder(
              hook,
              kept.filter((registration) => registration.hook === hook),
            ),
          );
        ordered = next;
      }),
    handlers: (hook) => ordered.get(hook) ?? [],
  };
};
