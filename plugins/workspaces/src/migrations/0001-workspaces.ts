import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  projects TEXT NOT NULL,
  archived INTEGER NOT NULL CHECK (archived IN (0, 1))
) STRICT`;
  yield* sql`CREATE TABLE sessions (
  session TEXT PRIMARY KEY,
  workspace TEXT NOT NULL REFERENCES workspaces (id)
) STRICT`;
});
