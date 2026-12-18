import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TranscriptApi } from "./api.ts";
import { Entry } from "./entry.ts";
import { Seq, type SessionId } from "./ids.ts";
import { pageSize } from "./page-size.ts";
import type { WakeUps } from "./wake-ups.ts";

const decodeRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...Entry.fields, data: Schema.fromJsonString(Schema.Json) })),
);
const encodeData = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));
const encodeRows = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        kind: Schema.String,
        key: Schema.NullOr(Schema.String),
        data: Schema.String,
      }),
    ),
  ),
);
const encodeValues = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

type Range = typeof TranscriptApi.actions.read.input.Type;
type Write = typeof TranscriptApi.actions.write.input.Type;

export const entries = (sql: SqlClient.SqlClient, wakeUps: WakeUps) => {
  const select = sql.literal(
    "SELECT seq, session_id AS session, created_at AS at, kind, key, data FROM entries",
  );
  const decoded = (rows: ReadonlyArray<unknown>) => Effect.orDie(decodeRows(rows));
  const lastOf = (session: SessionId) =>
    Effect.map(
      sql<{ readonly last: Seq | null }>`
        SELECT MAX(seq) AS last FROM entries WHERE session_id = ${session}
      `,
      ([row]) => row?.last ?? null,
    );
  return {
    read: ({ session, after, before, order = "asc", limit = pageSize, where }: Range) =>
      Effect.gen(function* () {
        const values = where === undefined ? null : yield* Effect.orDie(encodeValues(where.values));
        const direction = sql.literal(order === "asc" ? "ASC" : "DESC");
        const range = sql`
          WHERE session_id = ${session}
          ${after === undefined ? sql.literal("") : sql`AND seq > ${after}`}
          ${before === undefined ? sql.literal("") : sql`AND seq < ${before}`}
          ${where === undefined ? sql.literal("") : sql`AND ${sql(where.field)} IN (SELECT value FROM json_each(${values}))`}
          ORDER BY seq ${direction}
          LIMIT ${limit}
        `;
        // Unforced, SQLite orders by entries_session_seq and reads every entry of the session to find a rare kind.
        const selected =
          where === undefined
            ? sql`${select} ${range}`
            : sql`
                ${select}
                WHERE seq IN (SELECT seq FROM entries INDEXED BY entries_session_kind_seq ${range})
                ORDER BY seq ${direction}
              `;
        return yield* sql.withTransaction(
          Effect.all({
            entries: Effect.flatMap(selected, decoded),
            last: lastOf(session),
          }),
        );
      }),
    head: Effect.map(
      sql<{ readonly head: number | null }>`SELECT MAX(seq) AS head FROM entries`,
      ([row]) => Seq.make(row?.head ?? 0),
    ),
    after: (seq: Seq) =>
      Effect.flatMap(sql`${select} WHERE seq > ${seq} ORDER BY seq LIMIT ${pageSize}`, decoded),
    write: ({ session, entries, expect }: Write) =>
      Effect.gen(function* () {
        const rows = yield* Effect.forEach(entries, ({ kind, key, data }) =>
          Effect.map(Effect.orDie(encodeData(data)), (json) => ({
            kind,
            key: key ?? null,
            data: json,
          })),
        );
        const json = yield* Effect.orDie(encodeRows(rows));
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const exists = yield* sql`SELECT 1 FROM sessions WHERE id = ${session}`;
            if (exists.length === 0) return { _tag: "NoSession" } as const;
            const [held] = yield* sql<{ readonly key: string; readonly seq: Seq }>`
              SELECT e.key, e.seq FROM json_each(${json}) AS j
              CROSS JOIN entries AS e ON e.session_id = ${session} AND e.key = j.value ->> 'key'
              ORDER BY j.key LIMIT 1
            `;
            if (held !== undefined) return { _tag: "Duplicate", ...held } as const;
            const last = yield* lastOf(session);
            if (expect !== undefined && expect.last !== last)
              return { _tag: "Conflict", last } as const;
            const at = yield* Clock.currentTimeMillis;
            const inserted = yield* sql<{ readonly seq: Seq }>`
              INSERT INTO entries (session_id, kind, key, data, created_at)
              SELECT ${session}, j.value ->> 'kind', j.value ->> 'key', j.value ->> 'data', ${at}
              FROM json_each(${json}) AS j ORDER BY j.key
              RETURNING seq
            `;
            const seqs = inserted.map(({ seq }) => seq).toSorted((a, b) => a - b);
            yield* sql.afterCommit(wakeUps.wake);
            return { _tag: "Written", seqs } as const;
          }),
        );
      }),
  };
};

export type Entries = ReturnType<typeof entries>;
