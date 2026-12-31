import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { Entry, Seq, SessionId } from "@usepico/transcript/api";
import entryTables from "./migrations/0001-entries.ts";

export const HeldId = Schema.Int.pipe(Schema.brand("HeldId"));
export type HeldId = typeof HeldId.Type;

export type TableFailed = SqlError.SqlError | Schema.SchemaError;

const Rows = Schema.Array(
  Schema.Struct({ ...Entry.fields, data: Schema.fromJsonString(Schema.Json) }),
);
const decodeRows = Schema.decodeUnknownEffect(Rows);
const encodeEntries = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Entry)));
const encodeSessions = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(SessionId)));
const decodeSessions = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ session: SessionId })),
);
const decodeMarks = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ marked: Schema.Int })));
const decodeFound = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: HeldId, last: Schema.NullOr(Seq) })),
);
const decodeIds = Schema.decodeUnknownEffect(Schema.NonEmptyArray(Schema.Struct({ id: HeldId })));

const over = (sql: SqlClient.SqlClient, pico: string) => {
  const columns = sql.literal("seq, session, at, kind, key, data");
  const selected = (id: HeldId) =>
    sql`SELECT ${columns} FROM device_entries JOIN device_sessions ON id = held WHERE held = ${id}`;
  const insert = (id: HeldId, json: string) => sql`
    INSERT INTO device_entries (held, seq, at, kind, key, data)
    SELECT device_sessions.id, value ->> 'seq', value ->> 'at', value ->> 'kind', value ->> 'key',
      value -> 'data'
    FROM device_sessions, json_each(${json}) WHERE device_sessions.id = ${id}
    ON CONFLICT (held, seq) DO NOTHING
  `;
  return {
    sessions: sql`SELECT session FROM device_sessions WHERE pico = ${pico}`.pipe(
      Effect.flatMap(decodeSessions),
      Effect.map((rows) => rows.map(({ session }) => session)),
    ),
    find: (session: SessionId) =>
      sql`
        SELECT id, (SELECT MAX(seq) FROM device_entries WHERE held = id) AS last
        FROM device_sessions WHERE pico = ${pico} AND session = ${session}
      `.pipe(
        Effect.flatMap(decodeFound),
        Effect.map(([row]) =>
          row === undefined ? null : { id: row.id, last: row.last ?? Seq.make(0) },
        ),
      ),
    all: (id: HeldId) => Effect.flatMap(sql`${selected(id)} ORDER BY seq`, decodeRows),
    latest: (id: HeldId, kind: string) =>
      sql`${selected(id)} AND kind = ${kind} ORDER BY seq DESC LIMIT 1`.pipe(
        Effect.flatMap(decodeRows),
        Effect.map(([row]) => row ?? null),
      ),
    hold: (session: SessionId, entries: ReadonlyArray<Entry>) =>
      Effect.flatMap(encodeEntries(entries), (json) =>
        sql.withTransaction(
          Effect.gen(function* () {
            const [{ id }] = yield* Effect.flatMap(
              sql`
                INSERT INTO device_sessions (pico, session) VALUES (${pico}, ${session})
                RETURNING id
              `,
              decodeIds,
            );
            yield* insert(id, json);
            return id;
          }),
        ),
      ),
    append: (id: HeldId, entries: ReadonlyArray<Entry>) =>
      Effect.asVoid(Effect.flatMap(encodeEntries(entries), (json) => insert(id, json))),
    fill: (id: HeldId, entries: ReadonlyArray<Entry>) =>
      Effect.asVoid(
        Effect.flatMap(
          encodeEntries(entries),
          (json) => sql`
            UPDATE device_entries SET data = entry.value -> 'data'
            FROM json_each(${json}) AS entry
            WHERE held = ${id} AND seq = entry.value ->> 'seq'
          `,
        ),
      ),
    deleted: (session: SessionId) =>
      sql`SELECT 1 AS marked FROM device_deleted WHERE pico = ${pico} AND session = ${session}`.pipe(
        Effect.flatMap(decodeMarks),
        Effect.map((rows) => rows.length > 0),
      ),
    forget: (sessions: ReadonlyArray<SessionId>, deleted: ReadonlyArray<SessionId>) =>
      Effect.flatMap(
        Effect.zip(encodeSessions(sessions), encodeSessions(deleted)),
        ([json, deletedJson]) => {
          const theirs = sql`pico = ${pico} AND session IN (SELECT value FROM json_each(${json}))`;
          return sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
              INSERT OR IGNORE INTO device_deleted (pico, session)
              SELECT ${pico}, value FROM json_each(${deletedJson})
            `;
              yield* sql`DELETE FROM device_entries WHERE held IN (SELECT id FROM device_sessions WHERE ${theirs})`;
              yield* sql`DELETE FROM device_sessions WHERE ${theirs}`;
            }),
          );
        },
      ),
  };
};

export type DeviceEntries = ReturnType<typeof over>;

// The entries the device holds of the sessions of one pico. A session has a row once the first array
// of its outline came, so one without entries is told from one the device never saw.
export const deviceEntries = (pico: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // Without its tables every call fails, and what the window shows stays in memory.
    yield* Effect.catch(entryTables, (error) =>
      Effect.logWarning("this device cannot store conversations", error),
    );
    return over(sql, pico);
  });
