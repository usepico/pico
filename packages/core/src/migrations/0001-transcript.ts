import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  cwd TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT`;
  yield* sql`CREATE TABLE entries (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT`;
  yield* sql`CREATE INDEX entries_session_seq ON entries (session_id, seq)`;
  yield* sql`CREATE INDEX entries_run_marks ON entries (session_id, seq)
  WHERE kind IN ('run-start', 'run-end')`;
});
