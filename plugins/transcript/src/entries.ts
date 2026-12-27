import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TranscriptApi } from "./api.ts";
import { Entry } from "./entry.ts";
import { Seq, type SessionId } from "./ids.ts";
import { pageSize } from "./page-size.ts";
import type { WakeUps } from "./wake-ups.ts";

const rowFields = { ...Entry.fields, data: Schema.fromJsonString(Schema.Json) };
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct(rowFields)));
const decodeAcross = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...rowFields, cwd: Schema.String })),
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
type Across = typeof TranscriptApi.actions.across.input.Type;
type First = typeof TranscriptApi.actions.first.input.Type;
type Newest = typeof TranscriptApi.actions.newest.input.Type;
type Write = typeof TranscriptApi.actions.write.input.Type;

export const entries = (sql: SqlClient.SqlClient, wakeUps: WakeUps) => {
  const select = sql.literal(
    "SELECT seq, session_id AS session, created_at AS at, kind, key, data FROM entries",
  );
  const decoded = (rows: ReadonlyArray<unknown>) => Effect.orDie(decodeRows(rows));
  const decodedWithCwd = (rows: ReadonlyArray<unknown>) => Effect.orDie(decodeAcross(rows));
  const lastOf = (session: SessionId) =>
    Effect.map(
      sql<{ readonly last: Seq | null }>`
        SELECT MAX(seq) AS last FROM entries WHERE session_id = ${session}
      `,
      ([row]) => row?.last ?? null,
    );
  const headOf = Effect.map(
    sql<{ readonly head: number | null }>`SELECT MAX(seq) AS head FROM entries`,
    ([row]) => Seq.make(row?.head ?? 0),
  );
  return {
    read: ({ session, after, before, order = "asc", limit = pageSize, where }: Range) =>
      Effect.gen(function* () {
        const direction = order === "asc" ? "ASC" : "DESC";
        const bounds = sql`
          ${after === undefined ? sql.literal("") : sql`AND seq > ${after}`}
          ${before === undefined ? sql.literal("") : sql`AND seq < ${before}`}
        `;
        const page = sql`ORDER BY seq ${sql.literal(direction)} LIMIT ${limit}`;
        const selected =
          where === undefined
            ? sql`${select} WHERE session_id = ${session} ${bounds} ${page}`
            : sql`
                ${select}
                WHERE seq IN (
                  SELECT seq FROM entries INDEXED BY entries_session_kind_seq
                  WHERE session_id = ${session}
                  ${bounds}
                  AND ${sql(where.field)} IN (SELECT value FROM json_each(${yield* Effect.orDie(encodeValues(where.values))}))
                  ${page}
                )
                ORDER BY seq ${sql.literal(direction)}
              `;
        return yield* sql.withTransaction(
          Effect.all({
            entries: Effect.flatMap(selected, decoded),
            last: lastOf(session),
          }),
        );
      }),
    first: ({ sessions, kind }: First) =>
      Effect.gen(function* () {
        const ids = yield* Effect.orDie(encodeValues(sessions));
        return yield* Effect.flatMap(
          sql`
            SELECT e.seq, e.session_id AS session, e.created_at AS at, e.kind, e.key, e.data
            FROM json_each(${ids}) AS wanted
            CROSS JOIN entries AS e ON e.seq = (
              SELECT MIN(seq) FROM entries INDEXED BY entries_session_kind_seq
              WHERE session_id = wanted.value AND kind = ${kind}
            )
            ORDER BY wanted.key
          `,
          decoded,
        );
      }),
    newest: ({ sessions, kinds }: Newest) =>
      Effect.gen(function* () {
        const ids = yield* Effect.orDie(encodeValues(sessions));
        const wanted = yield* Effect.orDie(encodeValues(kinds));
        return yield* sql.withTransaction(
          Effect.all({
            entries: Effect.flatMap(
              sql`
                SELECT e.seq, e.session_id AS session, e.created_at AS at, e.kind, e.key, e.data
                FROM json_each(${ids}) AS s
                CROSS JOIN json_each(${wanted}) AS k
                CROSS JOIN entries AS e ON e.seq = (
                  SELECT MAX(seq) FROM entries INDEXED BY entries_session_kind_seq
                  WHERE session_id = s.value AND kind = k.value
                )
                ORDER BY s.key, k.key
              `,
              decoded,
            ),
            head: headOf,
          }),
        );
      }),
    across: ({ kind, after, limit }: Across) =>
      Effect.flatMap(
        sql`
          SELECT e.seq, e.session_id AS session, e.created_at AS at, e.kind, e.key, e.data, s.cwd
          FROM entries AS e
          JOIN sessions AS s ON s.id = e.session_id
          WHERE e.kind = ${kind} AND e.seq > ${after}
          ORDER BY e.seq LIMIT ${limit}
        `,
        decodedWithCwd,
      ),
    head: headOf,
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
