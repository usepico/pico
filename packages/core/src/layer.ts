import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Migrator from "effect/sql/Migrator";
import type * as SqlError from "effect/sql/SqlError";
import { ignoreBootSteps, type OnBootStep } from "./boot-step.ts";
import { type Client, client } from "./client.ts";
import { database } from "./database.ts";
import { type HookOrders, hookOrders } from "./hook-orders.ts";
import { load } from "./load.ts";
import type { DatabaseTooNew } from "./migrate.ts";
import type { Enabled } from "./plugin.ts";
import { type PluginStatuses, pluginStatuses } from "./plugin-statuses.ts";
import { Store } from "./store.ts";

interface Options {
  readonly database: string;
  readonly data: string;
  readonly plugins: ReadonlyArray<Enabled>;
  readonly onBootStep?: OnBootStep;
  readonly setupTimeout?: Duration.Duration | undefined;
}

const layerOn = (options: Omit<Options, "database">) => {
  const boot = {
    onBootStep: options.onBootStep ?? ignoreBootSteps,
    setupTimeout: options.setupTimeout,
  };
  return Layer.effectContext(
    Effect.flatMap(load(options.data, options.plugins, boot), ({ statuses, started, state }) =>
      Effect.map(client(state, started.actionCall), (clients) =>
        Context.mergeAll(pluginStatuses(statuses), hookOrders(started), clients),
      ),
    ),
  ).pipe(Layer.provide(Store.layer), Layer.fresh);
};

export const layer = (
  options: Options,
): Layer.Layer<
  PluginStatuses | HookOrders | Client,
  DatabaseTooNew | SqlError.SqlError | Migrator.MigrationError,
  FileSystem.FileSystem
> => {
  const onBootStep = options.onBootStep ?? ignoreBootSteps;
  return layerOn(options).pipe(
    Layer.provide(
      Layer.unwrap(Effect.as(onBootStep({ _tag: "OpenDatabase" }), database(options.database))),
    ),
  );
};

export const layerSharingSql = (options: Options) =>
  layerOn(options).pipe(Layer.provideMerge(database(options.database)));
