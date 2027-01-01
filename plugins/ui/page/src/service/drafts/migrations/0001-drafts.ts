import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The triggers move an image with its draft and remove it in the statement that drops it from its
// draft, as a page that goes can lose every statement after the first.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS device_drafts (
  pico TEXT NOT NULL,
  session TEXT NOT NULL,
  draft TEXT NOT NULL,
  PRIMARY KEY (pico, session)
) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS device_draft_images (
  pico TEXT NOT NULL,
  session TEXT NOT NULL,
  image TEXT NOT NULL,
  type TEXT NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (pico, session, image)
) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS device_last_models (
  pico TEXT PRIMARY KEY,
  model TEXT NOT NULL
) STRICT`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS device_drafts_updated AFTER UPDATE ON device_drafts BEGIN
  UPDATE device_draft_images SET session = new.session
  WHERE pico = old.pico AND session = old.session AND old.session <> new.session;
  DELETE FROM device_draft_images
  WHERE pico = new.pico AND session = new.session AND image NOT IN (
    SELECT value ->> 'id' FROM json_each(new.draft, '$.images')
    UNION ALL
    SELECT image.value ->> 'id'
    FROM json_each(new.draft, '$.messages') AS message,
      json_each(message.value, '$.images') AS image
    UNION ALL
    SELECT value ->> 'id' FROM json_each(new.draft, '$.edit.before.images')
  );
END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS device_drafts_deleted AFTER DELETE ON device_drafts BEGIN
  DELETE FROM device_draft_images WHERE pico = old.pico AND session = old.session;
END`;
});
