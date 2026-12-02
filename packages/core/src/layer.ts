import * as Layer from "effect/Layer";
import type * as Migrator from "effect/sql/Migrator";
import type * as SqlError from "effect/sql/SqlError";
import { database } from "./database.ts";
import { load } from "./load.ts";
import type { LoadFailed } from "./load-failed.ts";
import type { DatabaseTooNew } from "./migrate.ts";
import type { Enabled } from "./plugin.ts";
import { Store } from "./store.ts";

export const layer = (options: {
  readonly database: string;
  readonly plugins: ReadonlyArray<Enabled>;
}): Layer.Layer<never, LoadFailed | DatabaseTooNew | SqlError.SqlError | Migrator.MigrationError> =>
  Layer.effectDiscard(load(options.plugins)).pipe(
    Layer.provide(Store.layer),
    Layer.fresh,
    Layer.provide(database(options.database)),
  );
