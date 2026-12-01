import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Struct from "effect/Struct";
import * as Tuple from "effect/Tuple";
import { Entry, Seq, SessionId } from "@pico/plugin-api";

export class SessionExists extends Schema.TaggedError<
  SessionExists,
  { readonly brand: unique symbol }
>()("SessionExists", {
  session: SessionId,
}) {}

export class ParentNotFound extends Schema.TaggedError<
  ParentNotFound,
  { readonly brand: unique symbol }
>()("ParentNotFound", {
  session: SessionId,
  parent: SessionId,
}) {}

export class SessionNotFound extends Schema.TaggedError<
  SessionNotFound,
  { readonly brand: unique symbol }
>()("SessionNotFound", {
  session: SessionId,
}) {}

export class CorruptEntry extends Schema.TaggedError<
  CorruptEntry,
  { readonly brand: unique symbol }
>()("CorruptEntry", {
  session: SessionId,
  seq: Schema.Int,
  message: Schema.String,
}) {}

export class DatabaseTooNew extends Schema.TaggedError<
  DatabaseTooNew,
  { readonly brand: unique symbol }
>()("DatabaseTooNew", {
  version: Schema.Int,
  newest: Schema.Int,
}) {}

type MemberFields = Schema.Struct.Fields & {
  readonly kind: Schema.Constraint;
  readonly data: Schema.Constraint;
};

type StoredFields<F extends MemberFields> = Struct.Simplify<
  Struct.Assign<F, { readonly data: Schema.fromJsonString<F["data"]> }>
>;

interface StoredMember extends Struct.Lambda {
  <F extends MemberFields>(member: Schema.Struct<F>): Schema.Struct<StoredFields<F>>;
  readonly "~lambda.out": this["~lambda.in"] extends Schema.Struct<infer F extends MemberFields>
    ? Schema.Struct<StoredFields<F>>
    : never;
}

// An entry as its row holds it: `data` is the JSON text of the kind's data.
const Stored = Entry.mapMembers(
  Tuple.map(
    Struct.lambda<StoredMember>((member) =>
      member.mapFields(Struct.assign({ data: Schema.fromJsonString(member.fields.data) })),
    ),
  ),
);

type BodyFields<F extends MemberFields> = Struct.Simplify<Pick<F, "kind" | "data">>;

interface BodyMember extends Struct.Lambda {
  <F extends MemberFields>(member: Schema.Struct<F>): Schema.Struct<BodyFields<F>>;
  readonly "~lambda.out": this["~lambda.in"] extends Schema.Struct<infer F extends MemberFields>
    ? Schema.Struct<BodyFields<F>>
    : never;
}

// What a caller appends: the store assigns `seq`, `session` and `at`.
const Body = Stored.mapMembers(
  Tuple.map(Struct.lambda<BodyMember>((member) => member.mapFields(Struct.pick(["kind", "data"])))),
);
type Body = typeof Body.Type;

export type Appended = Exclude<Body, { readonly kind: "input" }>;
export type Input = Extract<Body, { readonly kind: "input" }>["data"];

const migrations: ReadonlyArray<ReadonlyArray<string>> = [
  [
    `CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  cwd TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT`,
    `CREATE TABLE entries (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT`,
    `CREATE INDEX entries_session_seq ON entries (session_id, seq)`,
  ],
];

// auto_vacuum takes effect only before WAL and before the first table. macOS's SQLite opens a WAL
// file at synchronous = NORMAL, which can lose committed transactions on power loss.
const pragmas = [
  "PRAGMA auto_vacuum = INCREMENTAL",
  "PRAGMA journal_mode = WAL",
  "PRAGMA synchronous = FULL",
  "PRAGMA foreign_keys = ON",
  "PRAGMA secure_delete = ON",
];

const userVersion = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  const [row] = yield* sql<{ readonly user_version: number }>`PRAGMA user_version`;
  const version = row?.user_version ?? 0;
  if (version > migrations.length) {
    return yield* new DatabaseTooNew({ version, newest: migrations.length });
  }
  return version;
});

const migrate = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  const version = yield* userVersion(sql);
  for (const statements of migrations.slice(version)) {
    for (const statement of statements) yield* sql.unsafe(statement);
  }
  if (version < migrations.length) yield* sql.unsafe(`PRAGMA user_version = ${migrations.length}`);
});

interface TranscriptStoreShape {
  readonly createSession: (session: {
    readonly id: SessionId;
    readonly parent?: SessionId;
    readonly cwd: string;
  }) => Effect.Effect<void, SessionExists | ParentNotFound | SqlError.SqlError>;
  readonly sessionExists: (session: SessionId) => Effect.Effect<boolean, SqlError.SqlError>;
  readonly append: (
    session: SessionId,
    entry: Appended,
  ) => Effect.Effect<Entry, SessionNotFound | Schema.SchemaError | SqlError.SqlError>;
  readonly appendInput: (
    session: SessionId,
    input: Input,
  ) => Effect.Effect<Seq, SessionNotFound | Schema.SchemaError | SqlError.SqlError>;
  readonly read: (
    session: SessionId,
    options?: { readonly after?: Seq; readonly limit?: number },
  ) => Effect.Effect<ReadonlyArray<Entry>, CorruptEntry | SqlError.SqlError>;
  readonly deleteSession: (session: SessionId) => Effect.Effect<void, SqlError.SqlError>;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* userVersion(sql);
  for (const pragma of pragmas) yield* sql.unsafe(pragma);
  yield* sql.withTransaction(migrate(sql));

  const encodeBody = Schema.encodeEffect(Body);
  const decodeStored = Schema.decodeUnknownEffect(Stored);

  const sessionExists = (session: SessionId) =>
    Effect.map(sql`SELECT 1 FROM sessions WHERE id = ${session}`, (rows) => rows.length > 0);

  const insert = Effect.fnUntraced(function* (session: SessionId, body: typeof Body.Encoded) {
    const at = yield* Clock.currentTimeMillis;
    const [row] = yield* sql<{ readonly seq: Seq }>`
      INSERT INTO entries (session_id, kind, data, created_at)
      SELECT id, ${body.kind}, ${body.data}, ${at} FROM sessions WHERE id = ${session}
      RETURNING seq
    `;
    if (row === undefined) return yield* new SessionNotFound({ session });
    return { seq: row.seq, session, at, ...body };
  });

  return TranscriptStore.of({
    createSession: ({ id, parent, cwd }) =>
      sql.withTransaction(
        Effect.gen(function* () {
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
    append: (session, entry) =>
      encodeBody(entry).pipe(
        Effect.flatMap((body) => insert(session, body)),
        Effect.flatMap((row) => Effect.orDie(decodeStored(row))),
      ),
    appendInput: (session, input) =>
      encodeBody({ kind: "input", data: input }).pipe(
        Effect.flatMap((body) =>
          sql.withTransaction(
            Effect.gen(function* () {
              const [first] = yield* sql<{ readonly seq: Seq }>`
                SELECT seq FROM entries
                WHERE session_id = ${session} AND kind = 'input'
                  AND json_extract(data, '$.id') = json_extract(${body.data}, '$.id')
                ORDER BY seq LIMIT 1
              `;
              if (first !== undefined) return first.seq;
              return (yield* insert(session, body)).seq;
            }),
          ),
        ),
      ),
    read: (session, options) =>
      sql<{ readonly seq: number }>`
        SELECT seq, session_id AS session, created_at AS at, kind, data FROM entries
        WHERE session_id = ${session}
        ${options?.after === undefined ? sql.literal("") : sql`AND seq > ${options.after}`}
        ORDER BY seq
        ${options?.limit === undefined ? sql.literal("") : sql`LIMIT ${options.limit}`}
      `.pipe(
        Effect.flatMap((rows) =>
          Effect.forEach(rows, (row) =>
            decodeStored(row).pipe(
              Effect.mapError(
                (error) => new CorruptEntry({ session, seq: row.seq, message: error.message }),
              ),
            ),
          ),
        ),
      ),
    deleteSession: (session) => Effect.asVoid(sql`DELETE FROM sessions WHERE id = ${session}`),
  });
});

export class TranscriptStore extends Context.Service<TranscriptStore, TranscriptStoreShape>()(
  "@pico/core/TranscriptStore",
) {
  static readonly layer = (
    filename: string,
  ): Layer.Layer<TranscriptStore, SqlError.SqlError | DatabaseTooNew> =>
    Layer.effect(TranscriptStore, make).pipe(
      Layer.provide(SqliteClient.layer({ filename, disableWAL: true })),
    );
}
