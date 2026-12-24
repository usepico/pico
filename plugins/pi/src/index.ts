import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Scope from "effect/Scope";
import { ImagesApi } from "@usepico/images/api";
import { ActionFailed, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { ModelsApi } from "@usepico/models/api";
import { PiApi } from "./api.ts";
import { ownDir } from "./copy-dir.ts";
import { inCatalog } from "./catalog/in-catalog.ts";
import { pi } from "./pi.ts";
import type { Fetch } from "./model-call/retry-guard.ts";
import { Settings } from "./settings.ts";

export interface PiOptions {
  readonly fetch?: Fetch;
  readonly beforeLoad?: Effect.Effect<void>;
}

export const piPlugin = (options: PiOptions = {}) =>
  Plugin.define(PiApi, {
    requires: [ModelsApi, ImagesApi],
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
        const once = <A, E>(effect: Effect.Effect<A, E>) =>
          Effect.map(Effect.cached(Effect.forkIn(effect, scope)), Effect.flatMap(Fiber.join));
        const imported = yield* once(Effect.andThen(options.beforeLoad ?? Effect.void, pi));
        const loaded = yield* once(
          Effect.gen(function* () {
            const { credentials, keepPiFilesOut, modelCaller } = yield* imported;
            yield* keepPiFilesOut(homedir);
            const logins = yield* credentials(file, copies);
            return { ready: logins.ready, call: modelCaller(logins, options.fetch) };
          }).pipe(
            Effect.provide(BunFileSystem.layer),
            Effect.provideService(Scope.Scope, scope),
            Effect.mapError((error) => ActionFailed.failed(error.message)),
          ),
        );
        const readyProviders = Effect.flatMap(loaded, ({ ready }) => ready).pipe(
          Effect.orElseSucceed((): ReadonlySet<string> => new Set()),
        );
        // Importing pi-ai holds the thread for seconds, which would run past the setup deadline of
        // the plugin set up next. Started comes after every setup; a call made earlier starts it.
        yield* Hooks.on(
          KernelApi.hooks.started,
          () => Effect.asVoid(Effect.forkIn(loaded, scope)),
          { stage: "extend" },
        );
        yield* Hooks.on(
          ModelsApi.hooks.providers,
          (registered) =>
            Effect.gen(function* () {
              const { providers } = yield* imported;
              const ready = yield* readyProviders;
              return [
                ...registered,
                ...providers.map((each) => ({ ...each, ready: ready.has(each.provider) })),
              ];
            }),
          { stage: "extend", timeout: ModelsApi.actions.reply.timeout },
        );
        return {
          reply: {
            run: ({ model, system, tools, messages, cacheKey }) =>
              Effect.gen(function* () {
                const target = yield* inCatalog(model);
                const { call } = yield* loaded;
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

export default piPlugin();
