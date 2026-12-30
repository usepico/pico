import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { Sqlite } from "@usepico/sqlite";
import type { Device, DeviceId } from "./api.ts";
import devicesTable from "./migrations/0001-devices.ts";

const store = (sql: SqlClient.SqlClient) => ({
  insert: ({ id, name, pairedAt, lastSeenAt }: Device, tokenHash: string) =>
    Effect.orDie(sql`
      INSERT INTO devices (id, name, token_hash, paired_at, last_seen_at)
      VALUES (${id}, ${name}, ${tokenHash}, ${pairedAt}, ${lastSeenAt})
    `),
  list: Effect.orDie(sql<Device>`
    SELECT id, name, paired_at AS "pairedAt", last_seen_at AS "lastSeenAt"
    FROM devices ORDER BY rowid
  `),
  // Answers whether a device has this id and token.
  seen: (id: string, tokenHash: string, at: number) =>
    Effect.map(
      Effect.orDie(sql`
        UPDATE devices SET last_seen_at = ${at}
        WHERE id = ${id} AND token_hash = ${tokenHash}
        RETURNING id
      `),
      (rows) => rows.length > 0,
    ),
  has: (id: string) =>
    Effect.map(
      Effect.orDie(sql`SELECT id FROM devices WHERE id = ${id}`),
      (rows) => rows.length > 0,
    ),
  // Answers whether a device had this id.
  remove: (id: DeviceId) =>
    Effect.map(
      Effect.orDie(sql`DELETE FROM devices WHERE id = ${id} RETURNING id`),
      (rows) => rows.length > 0,
    ),
  clear: Effect.asVoid(Effect.orDie(sql`DELETE FROM devices`)),
});

export const openStore = (dir: string) =>
  Effect.map(Sqlite.open(`${dir}/devices.db`, { "0001_devices": devicesTable }), store);
