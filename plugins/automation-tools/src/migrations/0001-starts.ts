import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE starts (
  id TEXT PRIMARY KEY,
  session TEXT NOT NULL,
  automation TEXT NOT NULL,
  payload TEXT NOT NULL,
  start INTEGER NOT NULL,
  stopped INTEGER NOT NULL DEFAULT 0
) STRICT`;
});
