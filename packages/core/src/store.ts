import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import { Entry, type Seq, SessionId } from "@pico/plugin-api";

class SessionExists extends Schema.TaggedError<SessionExists, { readonly brand: unique symbol }>()(
  "SessionExists",
  {
    session: SessionId,
  },
) {}

class ParentNotFound extends Schema.TaggedError<
  ParentNotFound,
  { readonly brand: unique symbol }
>()("ParentNotFound", {
  session: SessionId,
  parent: SessionId,
}) {}

class SessionNotFound extends Schema.TaggedError<
  SessionNotFound,
  { readonly brand: unique symbol }
>()("SessionNotFound", {
  session: SessionId,
}) {}

class CorruptEntry extends Schema.TaggedError<CorruptEntry, { readonly brand: unique symbol }>()(
  "CorruptEntry",
  {
    session: SessionId,
    seq: Schema.Finite,
    message: Schema.String,
  },
) {}

export class DatabaseTooNew extends Schema.TaggedError<
  DatabaseTooNew,
  { readonly brand: unique symbol }
>()("DatabaseTooNew", {
  migration: Schema.Int,
  newest: Schema.Int,
}) {}

const InputData = Schema.fromJsonString(
  Entry.pipe(Schema.toTaggedUnion("kind")).cases.input.fields.data,
);
type Input = typeof InputData.Type;

const encodeInput = Schema.encodeEffect(InputData);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const decodeEntry = Schema.decodeUnknownEffect(Entry);

const loader = Migrator.fromRecord({
  "0001_transcript": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  cwd TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT`;
    yield* sql`CREATE TABLE entries (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT`;
    yield* sql`CREATE INDEX entries_session_seq ON entries (session_id, seq)`;
  }),
});

const migrate = Migrator.make({});

// auto_vacuum takes effect only before WAL and before the first table. macOS's SQLite opens a WAL
// file at synchronous = NORMAL, which can lose committed transactions on power loss.
const pragmas = [
  "PRAGMA auto_vacuum = INCREMENTAL",
  "PRAGMA journal_mode = WAL",
  "PRAGMA synchronous = FULL",
  "PRAGMA foreign_keys = ON",
  "PRAGMA secure_delete = ON",
];

const rejectNewer = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, newest: number) {
  const tables = yield* sql`
    SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
  `;
  if (tables.length === 0) return;
  const [row] = yield* sql<{ readonly migration: number | null }>`
    SELECT max(migration_id) AS migration FROM effect_sql_migrations
  `;
  const migration = row?.migration ?? 0;
  if (migration > newest) return yield* new DatabaseTooNew({ migration, newest });
});

interface Row {
  readonly seq: number;
  readonly session: string;
  readonly at: number;
  readonly kind: string;
  readonly data: string;
}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const newest = Math.max(...(yield* loader).map(([id]) => id));
  yield* rejectNewer(sql, newest);
  for (const pragma of pragmas) yield* sql.unsafe(pragma);
  yield* migrate({ loader });
  yield* rejectNewer(sql, newest);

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
