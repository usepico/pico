import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import transcript from "./migrations/0001-transcript.ts";

export class DatabaseTooNew extends Schema.TaggedError<
  DatabaseTooNew,
  { readonly brand: unique symbol }
>()("DatabaseTooNew", {
  migration: Schema.Int,
  newest: Schema.Int,
}) {}

const loader = Migrator.fromRecord({ "0001_transcript": transcript });

export const migrate = Migrator.make({})({ loader });

export const rejectNewer = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const newest = Math.max(...(yield* loader).map(([id]) => id));
  const tables = yield* sql`
    SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
  `;
  if (tables.length === 0) return;
  const [row] = yield* sql<{ readonly migration: number | null }>`
    SELECT max(migration_id) AS migration FROM effect_sql_migrations
  `;
  const migration = row?.migration ?? 0;
  if (migration > newest) return yield* new DatabaseTooNew({ migration, newest });
});
