import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import copyTables from "./migrations/0001-copies.ts";

export const copiesLimit = 100 * 1024 * 1024;
export const rowSize = 256 * 1024;
// The rows a statement removes: the database worker runs one statement at a time, so a copy of 20 MiB removed
// in one would hold up every other statement for about half a second.
const removedAtOnce = 2;

const decodeHeld = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, meta: Schema.String, size: Schema.Int })),
);
const decodeId = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodePart = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, part: Schema.String })),
);
const decodeRowsGone = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Int })));
const decodeCount = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Int })));
const decodeBytes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ bytes: Schema.instanceOf(Uint8Array) })),
);

const over = (sql: SqlClient.SqlClient, pico: string, plugin: string) => {
  const of = (key: string) => sql`pico = ${pico} AND plugin = ${plugin} AND key = ${key}`;
  // The next number of a count of uses, which no clock or tie can put out of order.
  const next = sql`(SELECT COALESCE(MAX(used), 0) + 1 FROM device_copies)`;
  // A copy goes row by row and its record last, so that a page that stops in between leaves a record
  // with missing rows, which reads as absent.
  const remove = (id: number) =>
    Effect.gen(function* () {
      while (
        (yield* sql`DELETE FROM device_copy_rows WHERE id = ${id} AND n IN (
          SELECT n FROM device_copy_rows WHERE id = ${id} LIMIT ${removedAtOnce}
        ) RETURNING n`.pipe(Effect.flatMap(decodeRowsGone))).length > 0
      );
      yield* sql`DELETE FROM device_copies WHERE id = ${id}`;
    });
  const removeAll = (ids: ReadonlyArray<{ readonly id: number }>) =>
    Effect.forEach(ids, ({ id }) => remove(id), { discard: true });
  return {
    use: (key: string, part: string) =>
      sql`UPDATE device_copies SET used = ${next} WHERE ${of(key)} AND part = ${part} RETURNING id, meta, size`.pipe(
        Effect.flatMap(decodeHeld),
        Effect.map(([row]) => row ?? null),
      ),
    row: (id: number, n: number) =>
      sql`SELECT bytes FROM device_copy_rows WHERE id = ${id} AND n = ${n}`.pipe(
        Effect.flatMap(decodeBytes),
        Effect.map(([row]) => row?.bytes ?? null),
      ),
    // The bytes the key's other parts hold.
    others: (key: string, part: string) =>
      sql`SELECT COALESCE(SUM(size), 0) AS n FROM device_copies WHERE ${of(key)} AND part != ${part}`.pipe(
        Effect.flatMap(decodeCount),
        Effect.map(([row]) => row?.n ?? 0),
      ),
    // Removes the keys other than this one that together pass room bytes, with all their parts, the key
    // used longest ago first.
    makeRoom: (key: string, room: number) =>
      sql`
        SELECT id FROM device_copies WHERE (pico, plugin, key) IN (
          SELECT pico, plugin, key FROM (
            SELECT pico, plugin, key, SUM(SUM(size)) OVER (ORDER BY MAX(used) DESC, MAX(id) DESC) AS total
            FROM device_copies WHERE NOT (${of(key)}) GROUP BY pico, plugin, key
          ) WHERE total > ${room}
        )
      `.pipe(Effect.flatMap(decodeId), Effect.flatMap(removeAll)),
    store: (key: string, part: string, meta: string, size: number) =>
      sql`
        INSERT INTO device_copies (pico, plugin, key, part, meta, size, used)
        VALUES (${pico}, ${plugin}, ${key}, ${part}, ${meta}, ${size}, ${next})
        RETURNING id
      `.pipe(
        Effect.flatMap(decodeId),
        Effect.map(([row]) => row?.id ?? null),
      ),
    addRow: (id: number, n: number, bytes: Uint8Array) =>
      sql`INSERT INTO device_copy_rows (id, n, bytes) VALUES (${id}, ${n}, ${bytes})`,
    dropPart: (key: string, part: string) =>
      sql`SELECT id FROM device_copies WHERE ${of(key)} AND part = ${part}`.pipe(
        Effect.flatMap(decodeId),
        Effect.flatMap(removeAll),
      ),
    // Removes the key's parts but the ones named.
    drop: (key: string, keep: ReadonlyArray<string> = []) =>
      sql`SELECT id, part FROM device_copies WHERE ${of(key)}`.pipe(
        Effect.flatMap(decodePart),
        Effect.map((rows) => rows.filter(({ part }) => !keep.includes(part))),
        Effect.flatMap(removeAll),
      ),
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
