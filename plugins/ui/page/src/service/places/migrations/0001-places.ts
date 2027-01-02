import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS device_tab_places (
  pico TEXT NOT NULL,
  tab TEXT NOT NULL,
  places TEXT NOT NULL,
  PRIMARY KEY (pico, tab)
) STRICT`;
});
