import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE positions (
  session TEXT PRIMARY KEY,
  through INTEGER NOT NULL
) STRICT`;
  yield* sql`CREATE TABLE origin (
  seq INTEGER NOT NULL
) STRICT`;
});
