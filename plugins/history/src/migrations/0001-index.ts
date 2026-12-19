import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE messages (
  seq INTEGER PRIMARY KEY,
  session TEXT NOT NULL,
  at INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  sender TEXT,
  text TEXT NOT NULL
) STRICT`;
  yield* sql`CREATE INDEX messages_session ON messages (session, seq)`;
  yield* sql`CREATE VIRTUAL TABLE words USING fts5(text, content = '', contentless_delete = 1)`;
  yield* sql`CREATE TABLE tailed (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  through INTEGER NOT NULL
) STRICT`;
});
