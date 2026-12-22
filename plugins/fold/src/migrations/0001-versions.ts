import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE ledger_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session TEXT NOT NULL,
  key TEXT NOT NULL,
  anchor INTEGER NOT NULL,
  summary TEXT,
  body TEXT,
  forgot INTEGER NOT NULL CHECK (forgot IN (0, 1)),
  CHECK (forgot = 0 OR (summary IS NULL AND body IS NULL)),
  CHECK (forgot = 1 OR summary IS NOT NULL)
) STRICT`;
  yield* sql`CREATE INDEX ledger_versions_session ON ledger_versions (session, id)`;
});
