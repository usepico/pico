import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE children (
  child TEXT PRIMARY KEY,
  parent TEXT NOT NULL,
  root TEXT NOT NULL,
  reported INTEGER NOT NULL
) STRICT`;
  yield* sql`CREATE TABLE open (
  child TEXT PRIMARY KEY REFERENCES children (child),
  job TEXT NOT NULL UNIQUE,
  start INTEGER NOT NULL,
  prompt TEXT
) STRICT`;
});
