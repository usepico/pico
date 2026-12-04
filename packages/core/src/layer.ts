import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Migrator from "effect/sql/Migrator";
import type * as SqlError from "effect/sql/SqlError";
import { type Client, client } from "./client.ts";
import { database } from "./database.ts";
import { type HookOrders, hookOrders } from "./hook-orders.ts";
import { load } from "./load.ts";
import type { LoadFailed } from "./load-failed.ts";
import type { DatabaseTooNew } from "./migrate.ts";
import type { Enabled } from "./plugin.ts";
import { type PluginStatuses, pluginStatuses } from "./plugin-statuses.ts";
import { Store } from "./store.ts";

export const layer = (options: {
  readonly database: string;
  readonly data: string;
  readonly plugins: ReadonlyArray<Enabled>;
}): Layer.Layer<
  PluginStatuses | HookOrders | Client,
  LoadFailed | DatabaseTooNew | SqlError.SqlError | Migrator.MigrationError,
  FileSystem.FileSystem
> =>
  Layer.effectContext(
    Effect.map(load(options.data, options.plugins), ({ statuses, started, state }) =>
      Context.mergeAll(
        pluginStatuses(statuses),
        hookOrders(started),
        client(state, started.actionCall),
      ),
    ),
  ).pipe(Layer.provide(Store.layer), Layer.fresh, Layer.provide(database(options.database)));
