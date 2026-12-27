import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { Sqlite } from "@usepico/sqlite";
import settingsTable from "./migrations/0001-settings.ts";
import { makeWakeUps, type WakeUps, watched } from "./wake-ups.ts";

const Rows = Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.String }));
const rowsOf = Schema.decodeUnknownEffect(Rows);

const store = (sql: SqlClient.SqlClient, changed: WakeUps) => ({
  all: Effect.orDie(Effect.flatMap(sql`SELECT key, value FROM settings`, rowsOf)).pipe(
    Effect.map((rows) => new Map(rows.map(({ key, value }) => [key, value]))),
  ),
  // Each value is the text of a Json value.
  save: (set: ReadonlyMap<string, string>, reset: ReadonlyArray<string>) =>
    Effect.orDie(
      sql.withTransaction(
        Effect.gen(function* () {
          for (const [key, value] of set)
            yield* sql`INSERT INTO settings (key, value) VALUES (${key}, ${value})
              ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
          for (const key of reset) yield* sql`DELETE FROM settings WHERE key = ${key}`;
        }),
      ),
    ).pipe(Effect.andThen(changed.wake), Effect.uninterruptible),
  watched: <A, E, R>(read: Effect.Effect<A, E, R>) => watched(changed, read),
});

export const openStore = (data: string) =>
  Effect.gen(function* () {
    const sql = yield* Sqlite.open(`${data}/settings.db`, { "0001_settings": settingsTable });
    return store(sql, yield* makeWakeUps);
  });
