import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { Hooks, Kernel, KernelApi, Plugin } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import { answer } from "./answer.ts";
import { ToolsApi } from "./api.ts";
import { deferredPart, toolRun, toolSearch } from "./model-text.ts";
import { registryOf } from "./registry.ts";

type Request = typeof LoopApi.hooks.request.value.Type;

export const tools = Plugin.define(ToolsApi, {
  requires: [KernelApi],
  setup: () =>
    Effect.gen(function* () {
      const warned = new Set<string>();
      const current = Effect.gen(function* () {
        const groups = yield* Hooks.run(ToolsApi.hooks.expose, []);
        const { registry, warnings } = registryOf(groups, yield* Kernel.catalog);
        for (const warning of warnings)
          if (!warned.has(warning)) {
            warned.add(warning);
            yield* Effect.logWarning(warning);
          }
        return registry;
      });
      yield* Hooks.on(LoopApi.hooks.request, (request) =>
        Effect.map(current, (registry): Request => {
          const eager = registry.tools
            .filter(({ mode }) => mode === "eager")
            .map(({ tool, description, input }) => ({ name: tool, description, input }));
          const deferred = registry.groups
            .map((group) => ({
              ...group,
              tools: group.tools.filter(({ mode }) => mode === "deferred"),
            }))
            .filter((group) => group.tools.length > 0);
          return deferred.length === 0
            ? { ...request, tools: [...request.tools, ...eager] }
            : {
                ...request,
                system: [...request.system, deferredPart(deferred)],
                tools: [...request.tools, ...eager, toolSearch, toolRun],
              };
        }),
      );
      yield* Hooks.on(
        LoopApi.hooks["tool-call"],
        (value) =>
          value.result !== null
            ? Effect.succeed(value)
            : Effect.map(
                Effect.flatMap(current, (registry) => answer(registry, value.call)),
                (result) => ({ ...value, result }),
              ),
        { timeout: Duration.hours(1) },
      );
    }),
});

export default tools;
