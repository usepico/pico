import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  Entry,
  ParentNotFound,
  type Seq,
  SessionExists,
  SessionId,
  SessionNotFound,
} from "@pico/plugin-api";
import { migrate, rejectNewer } from "./migrate.ts";

class CorruptEntry extends Schema.TaggedError<CorruptEntry, { readonly brand: unique symbol }>()(
  "CorruptEntry",
  {
    session: SessionId,
    seq: Schema.Finite,
    message: Schema.String,
  },
) {}

const InputData = Schema.fromJsonString(
  Entry.pipe(Schema.toTaggedUnion("kind")).cases.input.fields.data,
);
type Input = typeof InputData.Type;

const encodeInput = Schema.encodeEffect(InputData);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const decodeEntry = Schema.decodeUnknownEffect(Entry);

// auto_vacuum takes effect only before WAL and before the first table. macOS's SQLite opens a WAL
// file at synchronous = NORMAL, which can lose committed transactions on power loss.
const pragmas = [
  "PRAGMA auto_vacuum = INCREMENTAL",
  "PRAGMA journal_mode = WAL",
  "PRAGMA synchronous = FULL",
  "PRAGMA foreign_keys = ON",
  "PRAGMA secure_delete = ON",
];

interface Row {
  readonly seq: number;
  readonly session: string;
  readonly at: number;
  readonly kind: string;
  readonly data: string;
}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* rejectNewer;
  for (const pragma of pragmas) yield* sql.unsafe(pragma);
  yield* migrate;
  yield* rejectNewer;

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
      `.pipe(
        Effect.flatMap((rows) =>
          Effect.forEach(rows, (row) =>
            decodeJson(row.data).pipe(
              Effect.flatMap((data) => decodeEntry({ ...row, data })),
              Effect.mapError(
                (error) => new CorruptEntry({ session, seq: row.seq, message: error.message }),
              ),
            ),
          ),
        ),
      ),
    deleteSession: (session: SessionId) =>
      Effect.asVoid(sql`DELETE FROM sessions WHERE id = ${session}`),
  };
});
