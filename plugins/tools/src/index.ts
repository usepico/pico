import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { Actions, Hooks, Kernel, KernelApi, type PluginName, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import { answer } from "./answer.ts";
import { ToolsApi } from "./api.ts";
import { deferredPart, toolRun, toolSearch } from "./model-text.ts";
import {
  type Collected,
  offered,
  type Registration,
  registrationsOf,
  registryOf,
} from "./registry.ts";
import { runByName, searchAll } from "./run.ts";

type Request = typeof LoopApi.hooks.request.value.Type;

const collectionCap = Duration.seconds(12);
const startCheckTimeout = Duration.seconds(30);

export const tools = Plugin.define(ToolsApi, {
  requires: [KernelApi, LoopApi],
  setup: () =>
    Effect.gen(function* () {
      const warned = new Set<string>();
      const warn = (warning: string) =>
        Effect.suspend(() => {
          if (warned.has(warning)) return Effect.void;
          warned.add(warning);
          return Effect.logWarning(warning);
        });
      const registered = yield* Ref.make<ReadonlyArray<Registration>>([]);
      const collect = (plugin: PluginName) =>
        Hooks.run(ToolsApi.hooks.register, [], { plugins: [plugin] }).pipe(
          Effect.catchTag("HookFailed", () => Effect.succeed([])),
          Effect.map((groups): Collected => ({ plugin, groups })),
          Effect.timeoutOption(collectionCap),
          Effect.flatMap((collected) =>
            Option.isSome(collected)
              ? Effect.succeed(collected.value)
              : Effect.as(
                  Effect.logWarning(
                    `the tools of ${plugin} are left out: its pico/tools/register handlers did not return within ${Duration.format(collectionCap)}`,
                  ),
                  { plugin, groups: [] } satisfies Collected,
                ),
          ),
        );
      yield* Hooks.on(
        KernelApi.hooks["start-check"],
        ({ problems }) =>
          Effect.gen(function* () {
            const plugins = yield* Kernel.plugins;
            const collected = yield* Effect.forEach(plugins, collect, { concurrency: "unbounded" });
            const found = registrationsOf(collected, yield* Kernel.catalog);
            yield* Effect.forEach(found.warnings, (warning) => Effect.logWarning(warning), {
              discard: true,
            });
            yield* Ref.set(registered, found.registrations);
            return { problems: [...problems, ...found.problems] };
          }),
        { stage: "extend", timeout: startCheckTimeout },
      );
      const registryFor = ({
        session,
        cwd,
        plugins,
      }: Pick<Request, "session" | "cwd" | "plugins">) =>
        Effect.gen(function* () {
          const registrations = yield* Ref.get(registered);
          const { groups } = yield* Hooks.run(
            ToolsApi.hooks["session-tools"],
            { session, cwd, plugins, groups: offered(registrations, plugins) },
            { plugins },
          );
          const { registry, warnings } = registryOf(registrations, plugins, groups);
          yield* Effect.forEach(warnings, warn, { discard: true });
          return registry;
        });
      const current = (session: SessionId, cwd: string) =>
        Effect.flatMap(Actions.call(LoopApi.actions["plugins-on"], { session }), (plugins) =>
          registryFor({ session, cwd, plugins }),
        );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.map(registryFor(request), (registry): Request => {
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
                  system: [...request.system, { priority: 300, text: deferredPart(deferred) }],
                  tools: [...request.tools, ...eager, toolSearch, toolRun],
                };
          }),
        { stage: "extend" },
      );
      for (const [hook, how] of [
        [LoopApi.hooks["tool-call"], "run"],
        [LoopApi.hooks["resume-tool-call"], "resume"],
      ] as const)
        yield* Hooks.on(
          hook,
          (value) =>
            value.result !== null
              ? Effect.succeed(value)
              : Effect.map(
                  Effect.flatMap(registryFor(value), (registry) =>
                    answer(registry, value, warn, how),
                  ),
                  (result) => ({ ...value, result }),
                ),
          { stage: "extend", timeout: Duration.hours(1) },
        );
      return {
        run: {
          run: ({ session, cwd, name, input }) =>
            Effect.flatMap(current(session, cwd), (registry) =>
              runByName(registry, name, input, { session, cwd }),
            ),
        },
        search: {
          run: ({ session, cwd, query }) =>
            Effect.map(current(session, cwd), (registry) => searchAll(registry, query)),
        },
      };
    }),
});

export default tools;
