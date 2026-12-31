import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A copy's bytes sit in rows of 256 KiB at most, apart from its row, so that using a copy rewrites no byte
// and the database worker can run other statements between two rows of a large copy. The trigger removes
// the bytes in the statement that removes the copy, as a page that goes can lose every statement after
// the first.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS device_copies (
  id INTEGER PRIMARY KEY,
  pico TEXT NOT NULL,
  plugin TEXT NOT NULL,
  key TEXT NOT NULL,
  part TEXT NOT NULL,
  meta TEXT NOT NULL,
  size INTEGER NOT NULL,
  read_at INTEGER NOT NULL,
  used INTEGER NOT NULL,
  UNIQUE (pico, plugin, key, part)
) STRICT`;
  yield* sql`CREATE INDEX IF NOT EXISTS device_copies_used ON device_copies (used)`;
  yield* sql`CREATE TABLE IF NOT EXISTS device_copy_rows (
  id INTEGER NOT NULL,
  n INTEGER NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (id, n)
) STRICT`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS device_copies_deleted AFTER DELETE ON device_copies BEGIN
  DELETE FROM device_copy_rows WHERE id = old.id;
END`;
});
