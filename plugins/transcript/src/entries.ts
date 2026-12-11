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
      sql.withTransaction(
        Effect.all({
          entries: Effect.flatMap(
            sql`
              ${select}
              WHERE session_id = ${session}
              ${after === undefined ? sql.literal("") : sql`AND seq > ${after}`}
              ${before === undefined ? sql.literal("") : sql`AND seq < ${before}`}
              ${where === undefined ? sql.literal("") : sql`AND ${sql.in(where.field, where.values)}`}
              ORDER BY seq ${sql.literal(order === "asc" ? "ASC" : "DESC")}
              LIMIT ${limit}
            `,
            decoded,
          ),
          last: lastOf(session),
        }),
      ),
    head: Effect.map(
      sql<{ readonly head: number | null }>`SELECT MAX(seq) AS head FROM entries`,
      ([row]) => Seq.make(row?.head ?? 0),
    ),
    after: (seq: Seq) =>
      Effect.flatMap(sql`${select} WHERE seq > ${seq} ORDER BY seq LIMIT ${pageSize}`, decoded),
    write: ({ session, entries, expect }: Write) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const exists = yield* sql`SELECT 1 FROM sessions WHERE id = ${session}`;
          if (exists.length === 0) return { _tag: "NoSession" } as const;
          const keys = entries.flatMap(({ key }) => (key === undefined ? [] : [key]));
          const held = yield* sql<{ readonly key: string; readonly seq: Seq }>`
            SELECT key, seq FROM entries WHERE session_id = ${session} AND ${sql.in("key", keys)}
          `;
          for (const key of keys) {
            const found = held.find((row) => row.key === key);
            if (found !== undefined) return { _tag: "Duplicate", ...found } as const;
          }
          const last = yield* lastOf(session);
          if (expect !== undefined && expect.last !== last)
            return { _tag: "Conflict", last } as const;
          const at = yield* Clock.currentTimeMillis;
          const rows = yield* Effect.forEach(entries, ({ kind, key, data }) =>
            Effect.map(Effect.orDie(encodeData(data)), (json) => ({
              session_id: session,
              kind,
              key: key ?? null,
              data: json,
              created_at: at,
            })),
          );
          const inserted = yield* sql<{ readonly seq: Seq }>`
            INSERT INTO entries ${sql.insert(rows)} RETURNING seq
          `;
          const seqs = inserted.map(({ seq }) => seq).toSorted((a, b) => a - b);
          yield* sql.afterCommit(wakeUps.wake);
          return { _tag: "Written", seqs } as const;
        }),
      ),
  };
};

export type Entries = ReturnType<typeof entries>;
