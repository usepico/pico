import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE roots (
  id INTEGER PRIMARY KEY CHECK (id = 0),
  calls TEXT NOT NULL
) STRICT`;
  yield* sql`CREATE TABLE views (
  call TEXT PRIMARY KEY,
  shown INTEGER NOT NULL,
  bytes INTEGER NOT NULL
) STRICT`;
  yield* sql`CREATE INDEX views_shown ON views (shown)`;
  yield* sql`CREATE TABLE view_rows (
  call TEXT NOT NULL,
  key TEXT NOT NULL,
  ord TEXT NOT NULL,
  bytes INTEGER NOT NULL GENERATED ALWAYS AS (
    length(CAST(call AS BLOB)) + length(CAST(key AS BLOB)) + length(CAST(ord AS BLOB))
      + length(CAST(node AS BLOB))
  ) STORED,
  node TEXT NOT NULL,
  PRIMARY KEY (call, key)
) STRICT`;
  yield* sql`CREATE TABLE row_texts (
  call TEXT NOT NULL,
  key TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  PRIMARY KEY (call, key, sha256)
) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX row_texts_sha256 ON row_texts (sha256)`;
  yield* sql`CREATE TABLE row_devices (
  call TEXT NOT NULL,
  key TEXT NOT NULL,
  device TEXT NOT NULL,
  PRIMARY KEY (call, key, device)
) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX row_devices_device ON row_devices (device)`;
  yield* sql`CREATE TABLE rendered (
  device TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  PRIMARY KEY (device, sha256)
) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX rendered_sha256 ON rendered (sha256)`;
  yield* sql`CREATE TABLE texts (
  sha256 TEXT PRIMARY KEY,
  text TEXT NOT NULL
) STRICT`;
});
