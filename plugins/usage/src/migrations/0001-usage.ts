import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE requests (
  source TEXT NOT NULL,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  session TEXT,
  cwd TEXT,
  purpose TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT,
  input ANY NOT NULL,
  output ANY NOT NULL,
  cache_read ANY NOT NULL,
  cache_write ANY NOT NULL,
  PRIMARY KEY (source, id)
) STRICT`;
  yield* sql`CREATE INDEX requests_at ON requests (at)`;
  yield* sql`CREATE TABLE positions (
  source TEXT PRIMARY KEY,
  id TEXT NOT NULL
) STRICT`;
});
