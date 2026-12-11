import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TranscriptApi } from "./api.ts";
import { Entry, InputData } from "./entry.ts";
import { Seq, type SessionId } from "./ids.ts";
import { pageSize } from "./page-size.ts";
import type { WakeUps } from "./wake-ups.ts";

const decodeRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...Entry.fields, data: Schema.fromJsonString(InputData) })),
);
const encodeInput = Schema.encodeEffect(Schema.fromJsonString(InputData));

type Range = typeof TranscriptApi.actions.read.input.Type;

export const entries = (sql: SqlClient.SqlClient, wakeUps: WakeUps) => {
  const select = sql.literal(
    "SELECT seq, session_id AS session, created_at AS at, kind, data FROM entries",
  );
  const decoded = (rows: ReadonlyArray<unknown>) => Effect.orDie(decodeRows(rows));
  return {
    read: ({ session, after, before, order = "asc", limit = pageSize }: Range) =>
      Effect.flatMap(
        sql`
          ${select}
          WHERE session_id = ${session}
          ${after === undefined ? sql.literal("") : sql`AND seq > ${after}`}
          ${before === undefined ? sql.literal("") : sql`AND seq < ${before}`}
          ORDER BY seq ${sql.literal(order === "asc" ? "ASC" : "DESC")}
          LIMIT ${limit}
        `,
        decoded,
      ),
    head: Effect.map(
      sql<{ readonly head: number | null }>`SELECT MAX(seq) AS head FROM entries`,
      ([row]) => Seq.make(row?.head ?? 0),
    ),
    after: (seq: Seq) =>
      Effect.flatMap(sql`${select} WHERE seq > ${seq} ORDER BY seq LIMIT ${pageSize}`, decoded),
    send: (session: SessionId, input: InputData) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const [first] = yield* sql<{ readonly seq: Seq }>`
            SELECT seq FROM entries
            WHERE session_id = ${session} AND kind = 'input'
              AND json_extract(data, '$.id') = ${input.id}
            ORDER BY seq LIMIT 1
          `;
          if (first !== undefined) return { _tag: "Duplicate", seq: first.seq } as const;
          const data = yield* Effect.orDie(encodeInput(input));
          const at = yield* Clock.currentTimeMillis;
          const [row] = yield* sql<{ readonly seq: Seq }>`
            INSERT INTO entries (session_id, kind, data, created_at)
            SELECT id, 'input', ${data}, ${at} FROM sessions WHERE id = ${session}
            RETURNING seq
          `;
          if (row === undefined) return { _tag: "NoSession" } as const;
          yield* sql.afterCommit(wakeUps.wake);
          return { _tag: "Sent", seq: row.seq } as const;
        }),
      ),
  };
};

export type Entries = ReturnType<typeof entries>;
