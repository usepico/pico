import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Scope from "effect/Scope";
import { ActionFailed, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { ModelsApi } from "./api.ts";
import { ownDir } from "./pi/copy-dir.ts";
import { inCatalog } from "./pi/in-catalog.ts";
import { pi } from "./pi/pi.ts";
import type { Fetch } from "./pi/retry-guard.ts";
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
        const dir = yield* Paths.data;
        const scope = yield* Scope.Scope;
        const homedir = yield* Paths.homedir;
        const file = settings.authFile ?? `${homedir}/.omp/agent/agent.db`;
        const copies = `${dir}/credentials`;
        yield* Effect.flatMap(FileSystem.FileSystem, (fs) => ownDir(fs, copies)).pipe(
          Effect.provide(BunFileSystem.layer),
        );
        const loaded = Effect.gen(function* () {
          yield* options.beforeLoad ?? Effect.void;
          const { credentials, keepPiFilesOut, modelCaller } = yield* pi;
          yield* keepPiFilesOut(homedir);
          return modelCaller(yield* credentials(file, copies), options.fetch);
        }).pipe(
          Effect.provide(BunFileSystem.layer),
          Effect.provideService(Scope.Scope, scope),
          Effect.mapError((error) => ActionFailed.failed(error.message)),
        );
        const ready = yield* Deferred.make<Effect.Success<typeof loaded>, ActionFailed>();
        const load = yield* Effect.cached(Effect.forkIn(Deferred.into(loaded, ready), scope));
        // Importing pi-ai holds the thread for seconds, which would run past the setup deadline of
        // the plugin set up next. Started comes after every setup; a call made earlier starts it.
        yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(load), { stage: "extend" });
        return {
          check: {
            run: ({ model }) =>
              Effect.map(inCatalog(model), ({ contextWindow }) => ({ contextWindow })),
          },
          reply: {
            run: ({ model, system, tools, messages, cacheKey }) =>
              Effect.gen(function* () {
                const target = yield* inCatalog(model);
                yield* load;
                const call = yield* Deferred.await(ready);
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
