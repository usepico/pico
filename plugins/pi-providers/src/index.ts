import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { ImagesApi } from "@usepico/images/api";
import { ActionFailed, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { ModelsApi } from "@usepico/models/api";
import { Setting, SettingsApi } from "@usepico/settings/api";
import { PiProvidersApi } from "./api.ts";
import { ownDir } from "./copy-dir.ts";
import { inCatalog } from "./catalog/in-catalog.ts";
import { pi } from "./pi.ts";
import type { Fetch } from "./model-call/retry-guard.ts";

const authFileSetting = {
  key: "pico/pi-providers/authFile",
  title: "Login file",
  description:
    "The path of the omp login file pico reads its model credentials from. Pico reads it again for each model request; with no path it uses ~/.omp/agent/agent.db.",
  schema: Schema.NullOr(Schema.String),
  default: null,
} as const;

export interface PiProvidersOptions {
  readonly fetch?: Fetch;
  readonly beforeLoad?: Effect.Effect<void>;
}

export const piProvidersPlugin = (options: PiProvidersOptions = {}) =>
  Plugin.define(PiProvidersApi, {
    requires: [ModelsApi, ImagesApi, SettingsApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Setting.define(authFileSetting);
        const dir = yield* Paths.data;
        const scope = yield* Scope.Scope;
        const homedir = yield* Paths.homedir;
        const file = Setting.get(authFileSetting).pipe(
          Effect.map((chosen) => chosen ?? `${homedir}/.omp/agent/agent.db`),
          Effect.mapError((error) => error.message),
        );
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
            run: ({ model, system, tools, messages, tail, cacheKey }) =>
              Effect.gen(function* () {
                const target = yield* inCatalog(model);
                const { call } = yield* loaded;
                return yield* call(
                  target,
                  model,
                  { system: system ?? [], tools: tools ?? [], messages, tail: tail ?? [] },
                  cacheKey,
                );
              }),
          },
        };
      }),
  });

export default piProvidersPlugin();
