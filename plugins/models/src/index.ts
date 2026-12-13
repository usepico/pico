import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Config from "effect/Config";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Scope from "effect/Scope";
import { ActionFailed, Hooks, KernelApi, Plugin, PluginData } from "@pico/kernel-api";
import { ModelsApi } from "./api.ts";
import { ownDir } from "./copy-dir.ts";
import { pi } from "./pi.ts";
import type { Fetch } from "./retry-guard.ts";
import { Settings } from "./settings.ts";

export interface ModelsOptions {
  readonly fetch?: Fetch;
  readonly beforeLoad?: Effect.Effect<void>;
}

export const modelsPlugin = (options: ModelsOptions = {}) =>
  Plugin.define(ModelsApi, {
    settings: Settings,
    setup: (settings) =>
      Effect.gen(function* () {
        const home = yield* Config.String("HOME");
        const dir = yield* PluginData.dir;
        const scope = yield* Scope.Scope;
        const file = settings.authFile ?? `${home}/.omp/agent/agent.db`;
        const copies = `${dir}/credentials`;
        yield* Effect.flatMap(FileSystem.FileSystem, (fs) => ownDir(fs, copies)).pipe(
          Effect.provide(BunFileSystem.layer),
        );
        const loaded = Effect.gen(function* () {
          yield* options.beforeLoad ?? Effect.void;
          const { catalogModel, credentials, keepPiFilesOut, modelCaller } = yield* pi;
          yield* keepPiFilesOut(home);
          const call = modelCaller(yield* credentials(file, copies), options.fetch);
          return { catalogModel, call };
        }).pipe(
          Effect.provide(BunFileSystem.layer),
          Effect.provideService(Scope.Scope, scope),
          Effect.mapError((error) => ActionFailed.failed(error.message)),
        );
        const ready = yield* Deferred.make<Effect.Success<typeof loaded>, ActionFailed>();
        const load = yield* Effect.cached(Effect.forkIn(Deferred.into(loaded, ready), scope));
        // Importing pi-ai holds the thread for seconds, which would run past the setup deadline of
        // the plugin set up next. Started comes after every setup, and after: "*" lets the other
        // handlers run before the import holds the thread; a call made earlier starts the load.
        yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(load), { after: "*" });
        return {
          reply: {
            run: ({ model, system, tools, messages, cacheKey }) =>
              Effect.gen(function* () {
                yield* load;
                const { catalogModel, call } = yield* Deferred.await(ready);
                const target = catalogModel(model);
                if (typeof target === "string") return yield* ActionFailed.failed(target);
                return yield* call(
                  target,
                  model,
                  { system: system ?? [], tools: tools ?? [], messages },
                  cacheKey,
                );
              }),
          },
        };
      }),
  });

export default modelsPlugin();
