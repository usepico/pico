import type * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import type * as SqlClient from "effect/sql/SqlClient";

export type Migrations = Readonly<
  Record<string, Effect.Effect<void, unknown, SqlClient.SqlClient>>
>;

export const migrate = (migrations: Migrations) =>
  Migrator.make({})({ loader: Migrator.fromRecord({ ...migrations }) });
