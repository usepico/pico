import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { type HandlerServices, Hooks, KernelApi, type PluginName } from "@pico/kernel-api";
import type { HookRegistry, Registration } from "./hook-registry.ts";

export const hooksFor = (
  owner: PluginName,
  registry: HookRegistry,
  services: () => Context.Context<HandlerServices>,
): Context.Context<Hooks> =>
  Context.make(
    Hooks,
    Hooks.of({
      on: (hook, handler, options) =>
        registry.register({
          owner,
          hook: hook.name,
          // Uses is compile-time only, and Hooks.on admits Kernel only where the services carry it.
          handler: handler as Registration["handler"],
          options: options ?? {},
          services: services(),
        }),
      run: (hook) =>
        Effect.die(
          new Error(
            hook.plugin === KernelApi.name
              ? `${owner} ran the hook ${hook.name}; only the kernel runs the hooks of ${KernelApi.name}`
              : `${owner} ran the hook ${hook.name}, but running a plugin-defined hook is not built yet`,
          ),
        ),
    }),
  );
