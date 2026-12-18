import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import deviceState from "./migrations/0001-device-state.ts";
import viewCache from "./migrations/0002-view-cache.ts";

// macOS's SQLite opens a WAL file at synchronous = NORMAL, which can lose committed transactions on
// power loss.
export const migrate = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`PRAGMA journal_mode = WAL`;
  yield* sql`PRAGMA synchronous = FULL`;
  yield* Migrator.make({})({
    loader: Migrator.fromRecord({
      "0001_device_state": deviceState,
      "0002_view_cache": viewCache,
    }),
  });
});
