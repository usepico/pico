import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { Call, HandlerOptions, HandlerServices, PluginName } from "@usepico/kernel-api";
import { hookOrder } from "./hook-order.ts";

export interface Registration {
  readonly owner: PluginName;
  readonly hook: string;
  readonly handler: (value: unknown) => Effect.Effect<unknown, unknown, HandlerServices>;
  readonly options: HandlerOptions;
  readonly services: (current: Call | undefined) => Context.Context<HandlerServices>;
}

export interface HookRegistry {
  readonly open: (owner: PluginName) => Effect.Effect<void>;
  readonly close: (owner: PluginName) => Effect.Effect<void>;
  readonly register: (registration: Registration) => Effect.Effect<void>;
  readonly order: (on: (plugin: PluginName) => boolean) => Effect.Effect<void>;
  readonly isOrdered: () => boolean;
  readonly handlers: (hook: string) => ReadonlyArray<Registration>;
}

export const hookRegistry = (): HookRegistry => {
  const open = new Set<PluginName>();
  const registered: Array<Registration> = [];
  let ordered: ReadonlyMap<string, ReadonlyArray<Registration>> | undefined;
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
      Effect.sync(() => {
        const kept = registered.filter(({ owner }) => on(owner));
        ordered = new Map(
          [...new Set(kept.map(({ hook }) => hook))].map((hook) => [
            hook,
            hookOrder(kept.filter((registration) => registration.hook === hook)),
          ]),
        );
      }),
    isOrdered: () => ordered !== undefined,
    handlers: (hook) => ordered?.get(hook) ?? [],
  };
};
