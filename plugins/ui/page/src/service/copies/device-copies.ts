import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import copyTables from "./migrations/0001-copies.ts";

export const copiesLimit = 100 * 1024 * 1024;
export const rowSize = 1024 * 1024;

const decodeHeld = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, meta: Schema.String, size: Schema.Int })),
);
const decodeId = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeBytes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ bytes: Schema.instanceOf(Uint8Array) })),
);

const over = (sql: SqlClient.SqlClient, pico: string, plugin: string) => {
  const at = (key: string, part: string) =>
    sql`pico = ${pico} AND plugin = ${plugin} AND key = ${key} AND part = ${part}`;
  // The next number of a count of uses, which no clock or tie can put out of order.
  const next = sql`(SELECT COALESCE(MAX(used), 0) + 1 FROM device_copies)`;
  return {
    use: (key: string, part: string) =>
      sql`UPDATE device_copies SET used = ${next} WHERE ${at(key, part)} RETURNING id, meta, size`.pipe(
        Effect.flatMap(decodeHeld),
        Effect.map(([row]) => row ?? null),
      ),
    row: (id: number, n: number) =>
      sql`SELECT bytes FROM device_copy_rows WHERE id = ${id} AND n = ${n}`.pipe(
        Effect.flatMap(decodeBytes),
        Effect.map(([row]) => row?.bytes ?? null),
      ),
    // Removes the copies other than this part's that together pass room bytes, the ones used longest ago
    // first.
    makeRoom: (key: string, part: string, room: number) => sql`
      DELETE FROM device_copies WHERE id IN (
        SELECT id FROM (
          SELECT id, SUM(size) OVER (ORDER BY used DESC, id DESC) AS total
          FROM device_copies WHERE NOT (${at(key, part)})
        ) WHERE total > ${room}
      )
    `,
    // Answers the copy's id, none when the part holds a copy read later.
    store: (key: string, part: string, meta: string, size: number, readAt: number) =>
      sql`
        INSERT INTO device_copies (pico, plugin, key, part, meta, size, read_at, used)
        VALUES (${pico}, ${plugin}, ${key}, ${part}, ${meta}, ${size}, ${readAt}, ${next})
        ON CONFLICT (pico, plugin, key, part) DO UPDATE SET
          meta = excluded.meta, size = excluded.size, read_at = excluded.read_at, used = excluded.used
        WHERE excluded.read_at >= device_copies.read_at
        RETURNING id
      `.pipe(
        Effect.flatMap(decodeId),
        Effect.map(([row]) => row?.id ?? null),
      ),
    addRow: (id: number, n: number, bytes: Uint8Array) =>
      sql`INSERT OR REPLACE INTO device_copy_rows (id, n, bytes) VALUES (${id}, ${n}, ${bytes})`,
    trim: (id: number, rows: number) =>
      sql`DELETE FROM device_copy_rows WHERE id = ${id} AND n >= ${rows}`,
    dropPart: (key: string, part: string) => sql`DELETE FROM device_copies WHERE ${at(key, part)}`,
    drop: (key: string) =>
      sql`DELETE FROM device_copies WHERE pico = ${pico} AND plugin = ${plugin} AND key = ${key}`,
  };
};

// The copies of one plugin in one pico, over the device database. Without its tables every call fails.
export const deviceCopies = (pico: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* Effect.catch(copyTables, (error) =>
      Effect.logWarning("this device cannot store copies", error),
    );
    return (plugin: string) => over(sql, pico, plugin);
  });
