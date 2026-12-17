import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE device_state (
  plugin TEXT NOT NULL,
  export TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (plugin, export)
) STRICT`;
});
