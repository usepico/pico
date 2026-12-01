import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import {
  ParentNotFound,
  type Seq,
  SessionExists,
  type SessionId,
  SessionNotFound,
} from "@pico/plugin-api";
import { decodeRow, encodeInput, type Input, type Row } from "./rows.ts";

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const sessionExists = (session: SessionId) =>
    Effect.map(sql`SELECT 1 FROM sessions WHERE id = ${session}`, (rows) => rows.length > 0);

  return {
    createSession: (session: {
      readonly id: SessionId;
      readonly parent?: SessionId;
      readonly cwd: string;
    }) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;
          if (yield* sessionExists(id)) return yield* new SessionExists({ session: id });
          if (parent !== undefined && !(yield* sessionExists(parent))) {
            return yield* new ParentNotFound({ session: id, parent });
          }
          const at = yield* Clock.currentTimeMillis;
          yield* sql`
            INSERT INTO sessions (id, parent_id, cwd, created_at)
            VALUES (${id}, ${parent ?? null}, ${cwd}, ${at})
          `;
        }),
      ),
    sessionExists,
    send: (session: SessionId, input: Input) =>
      encodeInput(input).pipe(
        Effect.flatMap((data) =>
          sql.withTransaction(
            Effect.gen(function* () {
              const [first] = yield* sql<{ readonly seq: Seq }>`
                SELECT seq FROM entries
                WHERE session_id = ${session} AND kind = 'input'
                  AND json_extract(data, '$.id') = ${input.id}
                ORDER BY seq LIMIT 1
              `;
              if (first !== undefined) return first.seq;
              const at = yield* Clock.currentTimeMillis;
              const [row] = yield* sql<{ readonly seq: Seq }>`
                INSERT INTO entries (session_id, kind, data, created_at)
                SELECT id, 'input', ${data}, ${at} FROM sessions WHERE id = ${session}
                RETURNING seq
              `;
              if (row === undefined) return yield* new SessionNotFound({ session });
              return row.seq;
            }),
          ),
        ),
      ),
    read: (session: SessionId, options?: { readonly after?: Seq; readonly limit?: number }) =>
      sql<Row>`
        SELECT seq, session_id AS session, created_at AS at, kind, data FROM entries
        WHERE session_id = ${session}
        ${options?.after === undefined ? sql.literal("") : sql`AND seq > ${options.after}`}
        ORDER BY seq
        ${options?.limit === undefined ? sql.literal("") : sql`LIMIT ${options.limit}`}
      `.pipe(Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(session, row)))),
    deleteSession: (session: SessionId) =>
      Effect.asVoid(sql`DELETE FROM sessions WHERE id = ${session}`),
  };
});

export class Store extends Context.Service<Store>()("@pico/core/Store", { make }) {
  static readonly layer = Layer.effect(this, this.make);
}
