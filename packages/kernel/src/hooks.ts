import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { Hooks, KernelApi, type PluginData, type PluginName } from "@pico/kernel-api";
import type { HookRegistry, Registration } from "./hook-registry.ts";

export const hooksFor = (
  owner: PluginName,
  registry: HookRegistry,
  services: () => Context.Context<PluginData | Hooks>,
): Context.Context<Hooks> =>
  Context.make(
    Hooks,
    Hooks.of({
      on: (hook, handler, options) =>
        registry.register({
          owner,
          hook: hook.name,
          // TODO(action execution, PR 3): give hook handlers Actions and Kernel. Until then a
          // handler that uses them fails, and the hook skips it.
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
