import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE assignments (
  session TEXT PRIMARY KEY,
  profile TEXT NOT NULL,
  inherited INTEGER NOT NULL
) STRICT`;
});
