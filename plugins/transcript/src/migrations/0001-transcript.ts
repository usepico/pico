import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  cwd TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT`;
  yield* sql`CREATE TABLE deleted_sessions (
  id TEXT PRIMARY KEY,
  deleted_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE TABLE entries (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  key TEXT,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT`;
  yield* sql`CREATE INDEX entries_session_seq ON entries (session_id, seq)`;
  yield* sql`CREATE INDEX entries_session_kind_seq ON entries (session_id, kind, seq)`;
  yield* sql`CREATE INDEX entries_kind_seq ON entries (kind, seq)`;
  yield* sql`CREATE UNIQUE INDEX entries_session_key ON entries (session_id, key) WHERE key IS NOT NULL`;
});
