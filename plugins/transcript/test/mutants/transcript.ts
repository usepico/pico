const sessions = "plugins/transcript/src/sessions.test.ts";
const send = "plugins/transcript/src/send.test.ts";
const read = "plugins/transcript/src/read.test.ts";
const tail = "plugins/transcript/src/tail.test.ts";
const restart = "plugins/transcript/src/restart.test.ts";
const database = "plugins/transcript/src/database.test.ts";

const created =
  "create answers Created, then Exists for the same id, and session answers its id and cwd, or null for an id never created";
const deleted =
  "delete answers Deleted, then NotFound, and leaves another session's entries readable";
const wiped =
  "a deleted session's text is in neither transcript.db nor its -wal once delete answers";
const sent =
  "appends an input from the calling plugin that read returns, and answers Duplicate with the first seq for its id again, appending nothing";
const bounds =
  "takes after and before as exclusive bounds, and with order desc and a limit answers the newest first";
const page = "answers the oldest 100 entries, oldest first, when given no bounds";
const rejects = "rejects a limit below 1 and a session id that is not a ULID as invalid";
const first =
  "first delivers the entry sent right after subscribe returns, never one sent before it";
const slow =
  "delivers all 150 entries sent after subscribing, in order, to a consumer that reads only after the last send";
const skips =
  "skips the entries of a session deleted before tail read them, then delivers the next entry";
const otherSession = "answers Sent for an input id that another session already has";
const restarted =
  "keeps sessions and entries, and the next send gets a seq above every seq issued before, a deleted session's included";

export default [
  {
    id: "transcript: create replaces an existing session",
    file: "plugins/transcript/src/sessions.ts",
    find: "ON CONFLICT (id) DO NOTHING",
    replace: "ON CONFLICT (id) DO UPDATE SET cwd = excluded.cwd",
    catcher: { test: sessions, title: created },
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
    id: "transcript: an input id is unique across sessions",
    file: "plugins/transcript/src/migrations/0001-transcript.ts",
    find: "ON entries (session_id, json_extract(data, '$.id')) WHERE kind = 'input'",
    replace: "ON entries (json_extract(data, '$.id')) WHERE kind = 'input'",
    catcher: { test: send, title: otherSession },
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
    id: "transcript: an input id is appended twice",
    file: "plugins/transcript/src/entries.ts",
    find: '          if (first !== undefined) return { _tag: "Duplicate", seq: first.seq } as const;\n',
    replace: "",
    catcher: { test: send, title: sent },
  },
  {
    id: "transcript: an input is from the transcript, not its caller",
    file: "plugins/transcript/src/index.ts",
    find: "from: call.by",
    replace: "from: TranscriptApi.name",
    catcher: { test: send, title: sent },
  },
  {
    id: "transcript: an input loses its sender",
    file: "plugins/transcript/src/entry.ts",
    find: "Schema.Struct({ id: InputId, from: PluginName, text: Schema.String })",
    replace: "Schema.Struct({ id: InputId, text: Schema.String })",
    catcher: { test: send, title: sent },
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
    id: "transcript: a send wakes no tail",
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
