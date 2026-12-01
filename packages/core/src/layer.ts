import * as Layer from "effect/Layer";
import type * as Migrator from "effect/sql/Migrator";
import type * as SqlError from "effect/sql/SqlError";
import type { Sessions, Transcript } from "@pico/plugin-api";
import { database } from "./database.ts";
import type { DatabaseTooNew } from "./migrate.ts";
import { sessions } from "./sessions.ts";
import { Store } from "./store.ts";
import { transcript } from "./transcript.ts";

export const layer = (options: {
  readonly database: string;
}): Layer.Layer<
  Sessions | Transcript,
  DatabaseTooNew | SqlError.SqlError | Migrator.MigrationError
> =>
  Layer.mergeAll(sessions, transcript).pipe(
    Layer.provide(Store.layer),
    Layer.fresh,
    Layer.provide(database(options.database)),
  );
