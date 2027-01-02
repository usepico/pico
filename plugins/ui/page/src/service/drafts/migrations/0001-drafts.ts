import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The triggers remove an image in the statement that drops it from its draft, as a page that goes can lose every statement after the first.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS device_drafts (
  pico TEXT NOT NULL,
  id TEXT NOT NULL,
  draft TEXT NOT NULL,
  PRIMARY KEY (pico, id)
) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS device_draft_images (
  pico TEXT NOT NULL,
  draft TEXT NOT NULL,
  image TEXT NOT NULL,
  type TEXT NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (pico, draft, image)
) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS device_last_models (
  pico TEXT PRIMARY KEY,
  model TEXT NOT NULL
) STRICT`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS device_drafts_updated AFTER UPDATE ON device_drafts BEGIN
  DELETE FROM device_draft_images
  WHERE pico = new.pico AND draft = new.id AND image NOT IN (
    SELECT value ->> 'id' FROM json_each(new.draft, '$.images')
    UNION ALL
    SELECT image.value ->> 'id'
    FROM json_each(new.draft, '$.messages') AS message,
      json_each(message.value, '$.images') AS image
    UNION ALL
    SELECT image.value ->> 'id'
    FROM json_each(new.draft, '$.edits') AS edit,
      json_each(edit.value, '$.images') AS image
  );
END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS device_drafts_deleted AFTER DELETE ON device_drafts BEGIN
  DELETE FROM device_draft_images WHERE pico = old.pico AND draft = old.id;
END`;
});
