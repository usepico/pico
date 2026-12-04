import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Core from "@pico/core";
import { type Boot, bootReport, bootWarnings } from "./boot-report.ts";
import { Config } from "./config-api.ts";
import { configFile } from "./config-file.ts";
import { configPlugin } from "./config-plugin.ts";
import { homeAt } from "./home.ts";
import { knownPlugins } from "./known-plugin.ts";
import { picoToml } from "./pico-toml.ts";
import { type Planned, planOf } from "./plan.ts";
import { uniqueIds, uniqueNames } from "./plugin-conflict.ts";
import { type Found, idOf, pluginsIn } from "./plugin-dirs.ts";
import { Plugins } from "./plugins-api.ts";
import { pluginsPlugin } from "./plugins-plugin.ts";

const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

const hosted = [Config.id, Plugins.id];

const atHost = hosted.map((id) => ({ _tag: "Host", id }) as const);

const located = (plugins: ReadonlyArray<Found>) =>
  plugins.flatMap((plugin) => {
    const id = idOf(plugin);
    return id === undefined ? [] : [{ _tag: "Directory", id, dir: plugin.dir } as const];
  });

const directories = (plans: ReadonlyArray<Extract<Planned, { readonly _tag: "Start" }>>) =>
  plans.map(({ dir, definition }) => ({ _tag: "Directory", id: definition.api.id, dir }) as const);

export const layer = (options: { readonly home: string; readonly builtins: string }) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = homeAt(path, options.home);
      const toml = yield* picoToml(home.picoToml);
      const found = [
        ...(yield* pluginsIn(path.resolve(options.builtins))),
        ...(yield* pluginsIn(home.plugins).pipe(
          Effect.catchIf(isNotFound, () => Effect.succeed([])),
        )),
      ];
      yield* uniqueIds([...atHost, ...located(found.filter(({ _tag }) => _tag !== "Misnamed"))]);
      const planned = yield* Effect.forEach(found, (plugin) => planOf(plugin, toml.plugins));
      const started = planned.flatMap((plan) => (plan._tag === "Start" ? [plan] : []));
      yield* uniqueNames([...atHost, ...directories(started)]);
      const warnings = bootWarnings(path, toml, hosted, found);
      yield* fs.makeDirectory(home.state, { recursive: true });
      const booted = yield* Deferred.make<Boot>();
      const shared = {
        file: yield* configFile(fs, path, home.picoToml),
        boot: toml,
        plugins: knownPlugins(hosted, found, planned),
      };
      const client = Layer.effectContext(
        Effect.map(Effect.context<Core.Client>(), Context.pick(Core.Client)),
      );
      return Layer.merge(bootReport(hosted, planned, warnings, booted), client).pipe(
        Layer.provide(
          Core.layer({
            database: home.database,
            data: home.data,
            plugins: [
              { definition: configPlugin(shared), settings: {} },
              { definition: pluginsPlugin(shared, booted), settings: {} },
              ...started.map(({ definition, settings }) => ({ definition, settings })),
            ],
          }),
        ),
      );
    }),
  );
