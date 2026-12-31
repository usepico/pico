import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// AUTOINCREMENT never gives an id out again, so a write that names the id of a deleted session's row
// matches no row, also once the session is held anew.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS device_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pico TEXT NOT NULL,
  session TEXT NOT NULL,
  UNIQUE (pico, session)
) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS device_entries (
  held INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  key TEXT,
  data TEXT NOT NULL,
  PRIMARY KEY (held, seq)
) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS device_deleted (
  pico TEXT NOT NULL,
  session TEXT NOT NULL,
  PRIMARY KEY (pico, session)
) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS device_entries_kind ON device_entries (held, kind, seq)`;
});
