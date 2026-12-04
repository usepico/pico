import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Core from "@pico/core";
import { bootReport } from "./boot-report.ts";
import { homeAt } from "./home.ts";
import { pluginTables } from "./pico-toml.ts";
import { planOf } from "./plan.ts";
import { uniqueIds, uniqueNames } from "./plugin-conflict.ts";
import { type Found, idOf, pluginsIn } from "./plugin-dirs.ts";

const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

const located = (plugins: ReadonlyArray<Found>) =>
  plugins.flatMap((plugin) => {
    const id = idOf(plugin);
    return id === undefined ? [] : [{ id, dir: plugin.dir }];
  });

export const layer = (options: { readonly home: string; readonly builtins: string }) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = homeAt(path, options.home);
      const tables = yield* pluginTables(home.picoToml);
      const found = [
        ...(yield* pluginsIn(path.resolve(options.builtins))),
        ...(yield* pluginsIn(home.plugins).pipe(
          Effect.catchIf(isNotFound, () => Effect.succeed([])),
        )),
      ];
      yield* uniqueIds(located(found.filter(({ _tag }) => _tag !== "Misnamed")));
      const planned = yield* Effect.forEach(found, (plugin) => planOf(plugin, tables));
      const started = planned.flatMap((plan) => (plan._tag === "Start" ? [plan] : []));
      yield* uniqueNames(started.map(({ dir, definition }) => ({ id: definition.api.id, dir })));
      const known = new Set<string>(located(found).map(({ id }) => id));
      const warnings = [...tables.keys()]
        .filter((id) => !known.has(id))
        .map((id) => ({ _tag: "UnknownPlugin", id }) as const);
      yield* fs.makeDirectory(home.state, { recursive: true });
      return bootReport(planned, warnings).pipe(
        Layer.provide(
          Core.layer({
            database: home.database,
            data: home.data,
            plugins: started.map(({ definition, settings }) => ({ definition, settings })),
          }),
        ),
      );
    }),
  );
