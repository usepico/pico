import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  session TEXT NOT NULL,
  owner TEXT NOT NULL,
  title TEXT NOT NULL,
  cancel TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('running', 'done', 'failed', 'cancelled')),
  started INTEGER NOT NULL,
  start INTEGER NOT NULL,
  ended INTEGER,
  report TEXT,
  delivered INTEGER NOT NULL DEFAULT 0
) STRICT`;
  yield* sql`CREATE INDEX jobs_session ON jobs (session, state)`;
  yield* sql`CREATE INDEX jobs_undelivered ON jobs (id) WHERE state <> 'running' AND delivered = 0`;
});
