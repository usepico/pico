import * as Arr from "effect/Array";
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
// SQLite walks entries_session_seq for `kind IN (...)`; one UNION ALL arm per kind lets it merge kind-index scans in seq order instead. The arms' cost grows per kind and passed one sort of the covering index's seqs between 32 and 48 kinds on a 5607-entry session.
const maxArms = 16;
const columns = "seq, session_id AS session, created_at AS at, kind, key, data";
const column = { kind: "kind" } as const satisfies Record<Field, string>;

type Range = typeof TranscriptApi.actions.read.input.Type;
type Field = NonNullable<Range["where"]>["field"];
type Write = typeof TranscriptApi.actions.write.input.Type;

export const entries = (sql: SqlClient.SqlClient, wakeUps: WakeUps) => {
  const select = sql.literal(`SELECT ${columns} FROM entries`);
  const decoded = (rows: ReadonlyArray<unknown>) => Effect.orDie(decodeRows(rows));
  const lastOf = (session: SessionId) =>
    Effect.map(
      sql<{ readonly last: Seq | null }>`
        SELECT MAX(seq) AS last FROM entries WHERE session_id = ${session}
      `,
      ([row]) => row?.last ?? null,
    );
  // Built as text: as tagged templates, the arms' statement objects cost a marks read about 3 µs, its margin over the seq walk.
  const byKind = (
    field: Field,
    kinds: ReadonlyArray<string>,
    range: {
      readonly session: SessionId;
      readonly after: Seq | undefined;
      readonly before: Seq | undefined;
      readonly direction: "ASC" | "DESC";
      readonly limit: number;
    },
  ) => {
    const bounds = [
      ...(range.after === undefined ? [] : [["AND seq > ?", range.after] as const]),
      ...(range.before === undefined ? [] : [["AND seq < ?", range.before] as const]),
    ];
    const arm = [
      `SELECT ${columns} FROM entries WHERE session_id = ? AND ${column[field]} = ?`,
      ...bounds.map(([text]) => text),
    ].join(" ");
    return sql.unsafe(
      `${kinds.map(() => arm).join(" UNION ALL ")} ORDER BY seq ${range.direction} LIMIT ?`,
      [
        ...kinds.flatMap((kind) => [range.session, kind, ...bounds.map(([, seq]) => seq)]),
        range.limit,
      ],
    );
  };
  return {
    read: ({ session, after, before, order = "asc", limit = pageSize, where }: Range) =>
      Effect.gen(function* () {
        const direction = order === "asc" ? "ASC" : "DESC";
        const bounds = sql`
          ${after === undefined ? sql.literal("") : sql`AND seq > ${after}`}
          ${before === undefined ? sql.literal("") : sql`AND seq < ${before}`}
        `;
        const page = sql`ORDER BY seq ${sql.literal(direction)} LIMIT ${limit}`;
        const kinds = where === undefined ? [] : Arr.dedupe(where.values);
        const selected =
          where === undefined
            ? sql`${select} WHERE session_id = ${session} ${bounds} ${page}`
            : kinds.length <= maxArms
              ? byKind(where.field, kinds, { session, after, before, direction, limit })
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
