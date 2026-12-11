const sessions = "plugins/transcript/src/sessions.test.ts";
const write = "plugins/transcript/src/write.test.ts";
const read = "plugins/transcript/src/read.test.ts";
const tail = "plugins/transcript/src/tail.test.ts";
const restart = "plugins/transcript/src/restart.test.ts";
const database = "plugins/transcript/src/database.test.ts";

const created =
  "create answers Created, then Exists for the same id, and session answers its id and cwd, or null for an id never created";
const listed =
  "list answers every session's id and cwd in id order, nothing on a fresh store, and drops a deleted session";
const deleted =
  "delete answers Deleted, then NotFound, and leaves another session's entries readable";
const wiped =
  "a deleted session's text is in neither transcript.db nor its -wal once delete answers";
const ordered =
  "writes the entries of one call in their order with rising seqs, and read returns each with its kind, key and data, and last at the newest";
const duplicate =
  "answers Duplicate with the key and its seq when the session holds the key, whatever expect says, and writes nothing";
const conflict =
  "with expect, writes only while the seq of the session's newest entry of any kind equals expect.last, and otherwise answers Conflict with that seq, writing nothing";
const noSession =
  "answers NoSession for a session that does not exist, which read answers as no entries and last null";
const allOrNone =
  "writes none of the entries when one holds a key the session has, and its Duplicate names the first such entry in the order given";
const invalidWrite =
  "rejects as invalid, writing nothing, entries that share a key, an empty kind or key, a kind or key with a lone surrogate, and an empty list";
const otherSession = "answers Written for a key that only another session holds";
const many =
  "writes more entries in one call than SQLite binds parameters in one statement, and checks all their keys";
const concurrent =
  "lets one of two concurrent writes with the same expect.last through, and answers the other Conflict with the winner's seq";
const uniqueKey = "holds one entry per key in a session, even for a row inserted without write";
const json = "stores any JSON value as data and read returns it equal";
const bounds =
  "takes after and before as exclusive bounds, and with order desc and a limit answers the newest first";
const page = "answers the oldest 100 entries, oldest first, when given no bounds";
const where =
  "with where In keeps the entries whose kind is listed, together with after, before, order and limit, and last stays the session's newest seq";
const manyKinds = "with where In takes more kinds than SQLite binds parameters in one statement";
const snapshot =
  "answers entries and last as of one moment, even while a write lands during the read";
const rejects =
  "rejects a limit below 1, a session id that is not a ULID, and a where with no values or another field as invalid";
const first =
  "first delivers the entry sent right after subscribe returns, never one sent before it";
const slow =
  "delivers all 150 entries sent after subscribing, in order, to a consumer that reads only after the last send";
const skips =
  "skips the entries of a session deleted before tail read them, then delivers the next entry";
const restarted =
  "keeps sessions and entries, and the next write gets a seq above every seq issued before, a deleted session's included";

export default [
  {
    id: "transcript: create replaces an existing session",
    file: "plugins/transcript/src/sessions.ts",
    find: "ON CONFLICT (id) DO NOTHING",
    replace: "ON CONFLICT (id) DO UPDATE SET cwd = excluded.cwd",
    catcher: { test: sessions, title: created },
  },
  {
    id: "transcript: list answers sessions in the order they were stored",
    file: "plugins/transcript/src/sessions.ts",
    find: "SELECT id, cwd FROM sessions ORDER BY id",
    replace: "SELECT id, cwd FROM sessions ORDER BY rowid",
    catcher: { test: sessions, title: listed },
  },
  {
    id: "transcript: list answers no session",
    file: "plugins/transcript/src/index.ts",
    find: "list: { run: () => Effect.orDie(stored.list) },",
    replace: "list: { run: () => Effect.succeed([]) },",
    catcher: { test: sessions, title: listed },
  },
  {
    id: "transcript: delete removes every session",
    file: "plugins/transcript/src/sessions.ts",
    find: "DELETE FROM sessions WHERE id = ${id} RETURNING id",
    replace: "DELETE FROM sessions WHERE id = ${id} OR 1 RETURNING id",
    catcher: { test: sessions, title: deleted },
  },
  {
    id: "transcript: a deleted session's entries stay",
    file: "plugins/transcript/src/migrations/0001-transcript.ts",
    find: "session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,",
    replace: "session_id TEXT NOT NULL,",
    catcher: { test: sessions, title: deleted },
  },
  {
    id: "transcript: delete leaves the WAL",
    file: "plugins/transcript/src/sessions.ts",
    find: "      yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;\n",
    replace: "",
    catcher: { test: sessions, title: wiped },
  },
  {
    id: "transcript: the database file is named after the data dir",
    file: "plugins/transcript/src/database.ts",
    find: "Sqlite.open(`${dir}/transcript.db`,",
    replace: 'Sqlite.open(`${dir}/${dir.slice(dir.lastIndexOf("/") + 1)}.db`,',
    catcher: {
      test: database,
      title: "is transcript.db in the plugin's data dir, whatever that dir is named",
    },
  },
  {
    id: "transcript: deleted text stays in free space",
    file: "plugins/transcript/src/database.ts",
    find: '"PRAGMA secure_delete = ON"',
    replace: '"PRAGMA secure_delete = OFF"',
    catcher: { test: sessions, title: wiped },
  },
  {
    id: "transcript: write answers Written with the seqs newest first",
    file: "plugins/transcript/src/entries.ts",
    find: ".toSorted((a, b) => a - b)",
    replace: ".toSorted((a, b) => b - a)",
    catcher: { test: write, title: ordered },
  },
  {
    id: "transcript: write ignores expect",
    file: "plugins/transcript/src/entries.ts",
    find: "if (expect !== undefined && expect.last !== last)",
    replace: "if (false)",
    catcher: { test: write, title: conflict },
  },
  {
    id: "transcript: expect compares against the newest run-start or run-end, not the newest entry",
    file: "plugins/transcript/src/entries.ts",
    find: "          const last = yield* lastOf(session);\n",
    replace:
      "          const last = yield* Effect.map(sql<{ readonly last: Seq | null }>`SELECT MAX(seq) AS last FROM entries WHERE session_id = ${session} AND kind IN ('run-start', 'run-end')`, ([row]) => row?.last ?? null);\n",
    catcher: { test: write, title: conflict },
  },
  {
    id: "transcript: Duplicate is checked after Conflict",
    file: "plugins/transcript/src/entries.ts",
    find: '            if (held !== undefined) return { _tag: "Duplicate", ...held } as const;\n            const last = yield* lastOf(session);\n            if (expect !== undefined && expect.last !== last)\n              return { _tag: "Conflict", last } as const;\n',
    replace:
      '            const last = yield* lastOf(session);\n            if (expect !== undefined && expect.last !== last)\n              return { _tag: "Conflict", last } as const;\n            if (held !== undefined) return { _tag: "Duplicate", ...held } as const;\n',
    catcher: { test: write, title: duplicate },
  },
  {
    id: "transcript: a held key is written again",
    file: "plugins/transcript/src/entries.ts",
    find: '            if (held !== undefined) return { _tag: "Duplicate", ...held } as const;\n',
    replace: "",
    catcher: { test: write, title: duplicate },
  },
  {
    id: "transcript: a write skips its entries with held keys and writes the rest",
    file: "plugins/transcript/src/entries.ts",
    find: 'if (held !== undefined) return { _tag: "Duplicate", ...held } as const;',
    replace:
      "if (held !== undefined) return yield* Effect.as(sql`INSERT OR IGNORE INTO entries (session_id, kind, key, data, created_at) SELECT ${session}, j.value ->> 'kind', j.value ->> 'key', j.value ->> 'data', 0 FROM json_each(${json}) AS j`, { _tag: \"Duplicate\", ...held } as const);",
    catcher: { test: write, title: allOrNone },
  },
  {
    id: "transcript: Duplicate names the oldest held key, not the first in the write",
    file: "plugins/transcript/src/entries.ts",
    find: "ORDER BY j.key LIMIT 1",
    replace: "ORDER BY e.seq LIMIT 1",
    catcher: { test: write, title: allOrNone },
  },
  {
    id: "transcript: a key is unique across sessions",
    file: "plugins/transcript/src/entries.ts",
    find: "CROSS JOIN entries AS e ON e.session_id = ${session} AND e.key",
    replace: "CROSS JOIN entries AS e ON e.key",
    catcher: { test: write, title: otherSession },
  },
  {
    id: "transcript: two entries of a session may share a key",
    file: "plugins/transcript/src/migrations/0001-transcript.ts",
    find: "CREATE UNIQUE INDEX entries_session_key",
    replace: "CREATE INDEX entries_session_key",
    catcher: { test: database, title: uniqueKey },
  },
  {
    id: "transcript: write binds a parameter per column of each entry",
    file: "plugins/transcript/src/entries.ts",
    find: "              INSERT INTO entries (session_id, kind, key, data, created_at)\n              SELECT ${session}, j.value ->> 'kind', j.value ->> 'key', j.value ->> 'data', ${at}\n              FROM json_each(${json}) AS j ORDER BY j.key\n",
    replace:
      "              INSERT INTO entries ${sql.insert(rows.map((row) => ({ session_id: session, ...row, created_at: at })))}\n",
    catcher: { test: write, title: many },
  },
  {
    id: "transcript: write checks and inserts outside a transaction",
    file: "plugins/transcript/src/entries.ts",
    find: "        return yield* sql.withTransaction(\n          Effect.gen(function* () {\n",
    replace: "        return yield* ((effect) => effect)(\n          Effect.gen(function* () {\n",
    catcher: { test: write, title: concurrent },
  },
  {
    id: "transcript: a session holds one keyed entry",
    file: "plugins/transcript/src/migrations/0001-transcript.ts",
    find: "ON entries (session_id, key) WHERE key IS NOT NULL",
    replace: "ON entries (session_id) WHERE key IS NOT NULL",
    catcher: { test: write, title: allOrNone },
  },
  {
    id: "transcript: write to a missing session is a defect",
    file: "plugins/transcript/src/entries.ts",
    find: '          if (exists.length === 0) return { _tag: "NoSession" } as const;\n',
    replace: "",
    catcher: { test: write, title: noSession },
  },
  {
    id: "transcript: entries of one write may share a key",
    file: "plugins/transcript/src/entry.ts",
    find: "return new Set(keys).size === keys.length;",
    replace: "return true;",
    catcher: { test: write, title: invalidWrite },
  },
  {
    id: "transcript: a kind may be empty",
    file: "plugins/transcript/src/entry.ts",
    find: "export const Kind = Schema.NonEmptyString.check(isWellFormed);",
    replace: "export const Kind = Schema.String.check(isWellFormed);",
    catcher: { test: write, title: invalidWrite },
  },
  {
    id: "transcript: a kind may hold a lone surrogate",
    file: "plugins/transcript/src/entry.ts",
    find: "export const Kind = Schema.NonEmptyString.check(isWellFormed);",
    replace: "export const Kind = Schema.NonEmptyString;",
    catcher: { test: write, title: invalidWrite },
  },
  {
    id: "transcript: a key may be empty",
    file: "plugins/transcript/src/entry.ts",
    find: "export const Key = Schema.NonEmptyString.check(isWellFormed);",
    replace: "export const Key = Schema.String.check(isWellFormed);",
    catcher: { test: write, title: invalidWrite },
  },
  {
    id: "transcript: a key may hold a lone surrogate",
    file: "plugins/transcript/src/entry.ts",
    find: "export const Key = Schema.NonEmptyString.check(isWellFormed);",
    replace: "export const Key = Schema.NonEmptyString;",
    catcher: { test: write, title: invalidWrite },
  },
  {
    id: "transcript: data comes back as its JSON text",
    file: "plugins/transcript/src/entries.ts",
    find: "data: Schema.fromJsonString(Schema.Json)",
    replace: "data: Schema.Json",
    catcher: { test: write, title: json },
  },
  {
    id: "transcript: read's after is inclusive",
    file: "plugins/transcript/src/entries.ts",
    find: "sql`AND seq > ${after}`",
    replace: "sql`AND seq >= ${after}`",
    catcher: { test: read, title: bounds },
  },
  {
    id: "transcript: read ignores before",
    file: "plugins/transcript/src/entries.ts",
    find: "sql`AND seq < ${before}`",
    replace: "sql`AND ${before} > 0`",
    catcher: { test: read, title: bounds },
  },
  {
    id: "transcript: read ignores order",
    file: "plugins/transcript/src/entries.ts",
    find: 'order === "asc" ? "ASC" : "DESC"',
    replace: '"ASC"',
    catcher: { test: read, title: bounds },
  },
  {
    id: "transcript: read ignores where",
    file: "plugins/transcript/src/entries.ts",
    find: "sql`AND ${sql(where.field)} IN (SELECT value FROM json_each(${values}))`",
    replace: 'sql.literal("")',
    catcher: { test: read, title: where },
  },
  {
    id: "transcript: read binds a parameter per kind of where",
    file: "plugins/transcript/src/entries.ts",
    find: "IN (SELECT value FROM json_each(${values}))",
    replace: "IN ${sql.in(where.values)}",
    catcher: { test: read, title: manyKinds },
  },
  {
    id: "transcript: read selects entries and last in two transactions",
    file: "plugins/transcript/src/entries.ts",
    find: "        return yield* sql.withTransaction(\n          Effect.all({\n",
    replace: "        return yield* ((effect) => effect)(\n          Effect.all({\n",
    catcher: { test: read, title: snapshot },
  },
  {
    id: "transcript: read's last applies where",
    file: "plugins/transcript/src/entries.ts",
    find: "            last: lastOf(session),\n",
    replace:
      '            last: Effect.map(sql<{ readonly last: Seq | null }>`SELECT MAX(seq) AS last FROM entries WHERE session_id = ${session} ${where === undefined ? sql.literal("") : sql`AND kind IN (SELECT value FROM json_each(${values}))`}`, ([row]) => row?.last ?? null),\n',
    catcher: { test: read, title: where },
  },
  {
    id: "transcript: read answers last null",
    file: "plugins/transcript/src/entries.ts",
    find: "            last: lastOf(session),\n",
    replace: "            last: Effect.succeed(null),\n",
    catcher: { test: write, title: ordered },
  },
  {
    id: "transcript: a page holds 50 entries",
    file: "plugins/transcript/src/page-size.ts",
    find: "export const pageSize = 100;",
    replace: "export const pageSize = 50;",
    catcher: { test: read, title: page },
  },
  {
    id: "transcript: read takes a limit of 0",
    file: "plugins/transcript/src/api.ts",
    find: "Schema.Int.check(Schema.isGreaterThan(0))",
    replace: "Schema.Int",
    catcher: { test: read, title: rejects },
  },
  {
    id: "transcript: where takes no values",
    file: "plugins/transcript/src/where.ts",
    find: "values: Schema.NonEmptyArray(Kind),",
    replace: "values: Schema.Array(Kind),",
    catcher: { test: read, title: rejects },
  },
  {
    id: "transcript: a session id is any string",
    file: "plugins/transcript/src/ids.ts",
    find: "export const SessionId = Schema.String.check(isUlid)",
    replace: "export const SessionId = Schema.String",
    catcher: { test: read, title: rejects },
  },
  {
    id: "transcript: tail starts at the oldest entry",
    file: "plugins/transcript/src/tail.ts",
    find: "const head = yield* Effect.orDie(entries.head);",
    replace: "const head = 0 as Seq;",
    catcher: { test: tail, title: first },
  },
  {
    id: "transcript: tail repeats its first page",
    file: "plugins/transcript/src/tail.ts",
    find: "Option.some(page.at(-1)?.seq ?? last)",
    replace: "Option.some(last)",
    catcher: { test: tail, title: slow },
  },
  {
    id: "transcript: a write wakes no tail",
    file: "plugins/transcript/src/wake-ups.ts",
    find: "for (const wakeUp of waiting) Queue.offerUnsafe(wakeUp, undefined);",
    replace: "void waiting;",
    catcher: { test: tail, title: first },
  },
  {
    id: "transcript: tail reads entries ahead of its consumer",
    file: "plugins/transcript/src/tail.ts",
    find: "      }),\n    );\n  });\n",
    replace: '      }),\n    ).pipe(Stream.buffer({ capacity: "unbounded" }));\n  });\n',
    catcher: { test: tail, title: skips },
  },
  {
    id: "transcript: a seq is reused after a delete",
    file: "plugins/transcript/src/migrations/0001-transcript.ts",
    find: "seq INTEGER PRIMARY KEY AUTOINCREMENT,",
    replace: "seq INTEGER PRIMARY KEY,",
    catcher: { test: restart, title: restarted },
  },
];
