import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Scheduler from "effect/Scheduler";
import * as TestClock from "effect/testing/TestClock";
import * as Core from "@pico/core";
import { Entry, InputId, SessionExists, Sessions, Transcript } from "@pico/plugin-api";
import { t0, ulid, sessionId, input, inputEntry, tempFile } from "../test/fixtures.ts";

const withCore = <A, E>(file: string, body: Effect.Effect<A, E, Sessions | Transcript>) =>
  Effect.provide(body, Core.layer({ database: file }));

const defectOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.catchDefect(Effect.as(effect, undefined), Effect.succeed);

const inspect = <A>(
  file: string,
  read: (db: Database) => A,
  options: { readonly readonly: boolean } = { readonly: true },
): A => {
  const db = new Database(file, options);
  try {
    return read(db);
  } finally {
    db.close();
  }
};

const schemaOf = (db: Database) => ({
  master: db
    .query<{ type: string; name: string; tbl_name: string; sql: string | null }, []>(
      "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name",
    )
    .all()
    .map((row) => ({ ...row, sql: row.sql?.replace(/\s+/gu, " ") ?? null })),
  migrations: db
    .query("SELECT migration_id, name, created_at FROM effect_sql_migrations ORDER BY migration_id")
    .all(),
  pragmas: ["auto_vacuum", "journal_mode"].map((name) => db.query(`PRAGMA ${name}`).get()),
});

const migrateAsNewerPico = (db: Database) =>
  db.run(`
    CREATE TABLE IF NOT EXISTS effect_sql_migrations (
      migration_id integer PRIMARY KEY NOT NULL,
      created_at datetime NOT NULL DEFAULT current_timestamp,
      name VARCHAR(255) NOT NULL
    );
    INSERT INTO effect_sql_migrations (migration_id, name) VALUES (1, 'transcript'), (2, 'later');
    CREATE TABLE later (id INTEGER PRIMARY KEY) STRICT;
  `);

interface RawRow {
  readonly seq: number | null;
  readonly session: string;
  readonly kind: string;
  readonly data: string;
  readonly at: number;
}

const plant = (file: string, rows: ReadonlyArray<RawRow>) =>
  inspect(
    file,
    (db) => {
      const insert = db.query<{ seq: number }, [number | null, string, string, string, number]>(
        "INSERT INTO entries (seq, session_id, kind, data, created_at) VALUES (?, ?, ?, ?, ?) RETURNING seq",
      );
      return rows.map((row) => insert.get(row.seq, row.session, row.kind, row.data, row.at)?.seq);
    },
    { readonly: false },
  );

const encodeEntry = Schema.encodeSync(Entry);
const decodeEntry = Schema.decodeUnknownSync(Entry);
const rawRow = (entry: Entry): RawRow => {
  const encoded = encodeEntry(entry);
  return { ...encoded, data: JSON.stringify(encoded.data) };
};

const model = { provider: "anthropic", model: "claude-sonnet-4.5", effort: "high" };
const usage = { input: 12, output: 240, cacheRead: 18000, cacheWrite: 900 };
const reply = (seen: number, content: ReadonlyArray<unknown>) => ({
  _tag: "Reply",
  model,
  seen,
  content,
  stop: "end",
  usage,
});

const s1Rows: ReadonlyArray<readonly [kind: string, data: unknown]> = [
  ["input", { id: ulid("N1"), from: "pico/chat", text: "The office printer stopped. Why?" }],
  ["run-start", {}],
  [
    "model-result",
    reply(1002, [
      { type: "thinking", text: "Check the print queue first." },
      { type: "call", id: "c1", action: "bash", input: { command: "lpstat -p" } },
    ]),
  ],
  [
    "action-result",
    {
      _tag: "Direct",
      call: "c1",
      outcome: {
        _tag: "Success",
        output: { exitCode: 0, stdout: "printer Office_Laser disabled - unable to connect" },
      },
    },
  ],
  ["model-result", reply(1004, [{ type: "text", text: "The queue disabled the printer." }])],
  ["run-end", { _tag: "Done" }],
  ["input", { id: ulid("N2"), from: "pico/chat", text: "Here is its admin page. Fix it." }],
  ["run-start", {}],
  [
    "model-result",
    reply(1008, [
      {
        type: "call",
        id: "c2",
        action: "repl",
        input: { code: "await pico.call('read', {path: 'cups.log'})" },
      },
    ]),
  ],
  [
    "action-result",
    {
      _tag: "Nested",
      call: "c2/1",
      parent: "c2",
      action: "read",
      input: { path: "cups.log" },
      outcome: { _tag: "Success", output: { text: "connection refused", lines: 1 } },
    },
  ],
  [
    "action-result",
    {
      _tag: "Direct",
      call: "c2",
      outcome: { _tag: "Success", output: { stdout: "connection refused" } },
    },
  ],
  [
    "model-result",
    {
      _tag: "Error",
      model,
      seen: 1011,
      error: { _tag: "Transient", message: "429 Too Many Requests", after: 2000 },
    },
  ],
  [
    "model-result",
    reply(1012, [
      { type: "call", id: "c3", action: "bash", input: { command: "cupsenable Office_Laser" } },
    ]),
  ],
  ["resume", {}],
  [
    "action-result",
    {
      _tag: "Direct",
      call: "c3",
      outcome: {
        _tag: "Failure",
        code: "interrupted",
        message: "pico restarted while this ran; it may or may not have taken effect",
      },
    },
  ],
  ["model-result", reply(1015, [{ type: "text", text: "The printer refuses connections." }])],
  ["run-end", { _tag: "Done" }],
];

describe("pico.db", () => {
  it.effect(
    "a new file holds the schema of design section 6, and opening it again changes nothing",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const s1 = sessionId("S1");
        const sent = yield* withCore(
          file,
          Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            yield* Sessions.send(s1, input("N1", "Hi"));
            return yield* Transcript.read(s1);
          }),
        );
        const created = inspect(file, schemaOf);
        expect(created).toStrictEqual({
          master: [
            {
              type: "table",
              name: "effect_sql_migrations",
              tbl_name: "effect_sql_migrations",
              sql: 'CREATE TABLE "effect_sql_migrations" ( migration_id integer PRIMARY KEY NOT NULL, created_at datetime NOT NULL DEFAULT current_timestamp, name VARCHAR(255) NOT NULL )',
            },
            {
              type: "table",
              name: "entries",
              tbl_name: "entries",
              sql: "CREATE TABLE entries ( seq INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, kind TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL ) STRICT",
            },
            {
              type: "index",
              name: "entries_session_seq",
              tbl_name: "entries",
              sql: "CREATE INDEX entries_session_seq ON entries (session_id, seq)",
            },
            {
              type: "table",
              name: "sessions",
              tbl_name: "sessions",
              sql: "CREATE TABLE sessions ( id TEXT PRIMARY KEY, parent_id TEXT REFERENCES sessions(id) ON DELETE CASCADE, cwd TEXT NOT NULL, created_at INTEGER NOT NULL ) STRICT",
            },
            {
              type: "index",
              name: "sqlite_autoindex_sessions_1",
              tbl_name: "sessions",
              sql: null,
            },
            {
              type: "table",
              name: "sqlite_sequence",
              tbl_name: "sqlite_sequence",
              sql: "CREATE TABLE sqlite_sequence(name,seq)",
            },
          ],
          migrations: [{ migration_id: 1, name: "transcript", created_at: expect.any(String) }],
          pragmas: [{ auto_vacuum: 2 }, { journal_mode: "wal" }],
        });
        expect(yield* withCore(file, Transcript.read(s1))).toStrictEqual(sent);
        expect(inspect(file, schemaOf)).toStrictEqual(created);
      }),
  );

  it.effect(
    "a file a newer pico migrated fails to open with DatabaseTooNew and stays as it was",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        inspect(
          file,
          (db) => {
            db.run("PRAGMA auto_vacuum = FULL");
            migrateAsNewerPico(db);
          },
          { readonly: false },
        );
        const before = inspect(file, schemaOf);
        const error = yield* Effect.flip(withCore(file, Effect.void));
        expect(error).toBeInstanceOf(Core.DatabaseTooNew);
        expect(error).toMatchObject({ _tag: "DatabaseTooNew", migration: 2, newest: 1 });
        expect(before.pragmas).toStrictEqual([{ auto_vacuum: 1 }, { journal_mode: "delete" }]);
        expect(inspect(file, schemaOf)).toStrictEqual(before);
      }),
  );

  it.effect(
    "a file a newer pico migrates while this one opens it fails to open with DatabaseTooNew",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        inspect(file, () => undefined, { readonly: false });
        const inWal = () =>
          inspect(
            file,
            (db) => db.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get(),
            { readonly: false },
          )?.journal_mode === "wal";
        const newerPico = Effect.gen(function* () {
          for (let polls = 0; polls < 1000 && !inWal(); polls++) yield* Effect.yieldNow;
          inspect(file, migrateAsNewerPico, { readonly: false });
        });
        const [opened] = yield* Effect.all([Effect.flip(withCore(file, Effect.void)), newerPico], {
          concurrency: "unbounded",
        }).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
        expect(opened).toMatchObject({ _tag: "DatabaseTooNew", migration: 2, newest: 1 });
      }),
  );

  it.effect("rows of every entry kind that another connection wrote read back decoded", () =>
    Effect.gen(function* () {
      const file = yield* tempFile;
      const s1 = sessionId("S1");
      const entries = s1Rows.map(([kind, data], i) =>
        decodeEntry({ seq: 1001 + i, session: s1, at: t0 + i * 1000, kind, data }),
      );
      expect(entries.map((entry) => entry.kind)).toStrictEqual([
        "input",
        "run-start",
        "model-result",
        "action-result",
        "model-result",
        "run-end",
        "input",
        "run-start",
        "model-result",
        "action-result",
        "action-result",
        "model-result",
        "model-result",
        "resume",
        "action-result",
        "model-result",
        "run-end",
      ]);
      const read = yield* withCore(
        file,
        Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/home/ada/.pico/work/S1" });
          plant(file, entries.map(rawRow));
          return yield* Transcript.read(s1);
        }),
      );
      expect(read).toStrictEqual(entries);
    }),
  );

  it.effect("an input the Entry schema rejects dies before anything is written", () =>
    Effect.gen(function* () {
      const file = yield* tempFile;
      const s1 = sessionId("S1");
      yield* withCore(
        file,
        Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          const unchecked = { id: "" as InputId, text: "Hi" };
          expect(yield* defectOf(Sessions.send(s1, unchecked))).toMatchObject({
            _tag: "SchemaError",
          });
          expect(yield* Transcript.read(s1)).toStrictEqual([]);
        }),
      );
    }),
  );

  it.effect("a read without after returns every entry of the session, one at seq 0 included", () =>
    Effect.gen(function* () {
      const file = yield* tempFile;
      const s1 = sessionId("S1");
      yield* withCore(
        file,
        Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          plant(file, [{ seq: 0, session: s1, kind: "run-start", data: "{}", at: t0 }]);
          const sent = yield* Sessions.send(s1, input("N1", "Hi"));
          expect(yield* Transcript.read(s1)).toStrictEqual([
            { seq: 0, session: s1, at: t0, kind: "run-start", data: {} },
            inputEntry(sent, s1, 0, "N1", "Hi"),
          ]);
        }),
      );
    }),
  );

  it.effect(
    "read returns seq order even when another index of the file orders entries otherwise",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const s1 = sessionId("S1");
        yield* withCore(
          file,
          Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            const tags = ["N3", "N2", "N1"];
            const seqs = yield* Effect.forEach(tags, (tag) => Sessions.send(s1, input(tag, "Hi")));
            // SQLite reads through this covering index when the query has no ORDER BY: data order.
            inspect(
              file,
              (db) =>
                db.run("CREATE INDEX by_data ON entries (session_id, kind, data, created_at)"),
              { readonly: false },
            );
            expect(yield* Transcript.read(s1)).toStrictEqual(
              seqs.map((seq, i) => inputEntry(seq, s1, 0, tags[i] ?? "", "Hi")),
            );
          }),
        );
      }),
  );

  it.effect(
    "a row that does not decode makes read die with a CorruptEntry naming the session and seq",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const [s1, s2, s3] = [sessionId("S1"), sessionId("S2"), sessionId("S3")];
        yield* withCore(
          file,
          Effect.gen(function* () {
            for (const session of [s1, s2, s3]) yield* Sessions.create({ id: session, cwd: "/w" });
            const before = yield* Sessions.send(s1, input("N1", "Hi"));
            const [planted] = plant(file, [
              { seq: null, session: s1, kind: "run-end", data: '{"_tag":"Failed"}', at: 0 },
              { seq: -1, session: s2, kind: "run-start", data: "{}", at: 0 },
              {
                seq: Number.MIN_SAFE_INTEGER - 1,
                session: s3,
                kind: "run-start",
                data: "{}",
                at: 0,
              },
            ]);
            yield* Sessions.send(s1, input("N2", "Hi again"));
            expect(yield* Transcript.read(s1, { limit: 1 })).toStrictEqual([
              inputEntry(before, s1, 0, "N1", "Hi"),
            ]);
            expect(yield* defectOf(Transcript.read(s1))).toMatchObject({
              _tag: "CorruptEntry",
              session: s1,
              seq: planted,
            });
            expect(yield* defectOf(Transcript.read(s2))).toMatchObject({
              _tag: "CorruptEntry",
              session: s2,
              seq: -1,
            });
            expect(yield* defectOf(Transcript.read(s3))).toMatchObject({
              _tag: "CorruptEntry",
              session: s3,
              seq: Number.MIN_SAFE_INTEGER - 1,
            });
          }),
        );
      }),
  );

  const latin1 = new TextDecoder("latin1");

  const copiesOnDisk = (file: string, text: string) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      let copies = 0;
      for (const path of [file, `${file}-wal`]) {
        if (!(yield* fs.exists(path))) continue;
        copies += latin1.decode(yield* fs.readFile(path)).split(text).length - 1;
      }
      return copies;
    }).pipe(Effect.provide(BunFileSystem.layer));

  it.effect(
    "once a session is deleted and the layer closes with no other reader, the file holds no copy of its entries' text",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const [s1, s2] = [sessionId("S1"), sessionId("S2")];
        const inline = "the office printer's admin password is hunter2";
        const overflow = "the backup printer's admin password is swordfish";
        yield* withCore(
          file,
          Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            yield* Sessions.create({ id: s2, cwd: "/work/S2" });
            yield* Sessions.send(s1, input("N1", inline));
            yield* Sessions.send(
              s1,
              input("N2", `${"printer log line\n".repeat(1000)}${overflow}`),
            );
            yield* Sessions.send(s2, input("N1", "Hi"));
          }),
        );
        expect(yield* copiesOnDisk(file, inline)).toBeGreaterThan(0);
        expect(yield* copiesOnDisk(file, overflow)).toBeGreaterThan(0);
        yield* withCore(file, Sessions.delete(s1));
        expect([
          yield* copiesOnDisk(file, inline),
          yield* copiesOnDisk(file, overflow),
        ]).toStrictEqual([0, 0]);
      }),
  );

  it.effect("another connection reads committed sessions and entries while the layer is open", () =>
    Effect.gen(function* () {
      const file = yield* tempFile;
      yield* withCore(
        file,
        Effect.gen(function* () {
          const s1 = sessionId("S1");
          yield* TestClock.setTime(t0);
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* TestClock.adjust("5 seconds");
          const sent = yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          const seen = inspect(file, (db) => ({
            sessions: db.query("SELECT id, parent_id, cwd, created_at FROM sessions").all(),
            entries: db
              .query("SELECT seq, session_id, kind, data, created_at FROM entries ORDER BY seq")
              .all(),
          }));
          expect(seen).toStrictEqual({
            sessions: [{ id: s1, parent_id: null, cwd: "/work/S1", created_at: t0 }],
            entries: [
              {
                seq: sent,
                session_id: s1,
                kind: "input",
                data: `{"id":"${ulid("N1")}","from":"pico/core","text":"Is the printer back?"}`,
                created_at: t0 + 5000,
              },
            ],
          });
        }),
      );
    }),
  );

  it.effect(
    "a create refused for an existing id leaves that session's row in the file as it was",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const [parent, s1] = [sessionId("P1"), sessionId("S1")];
        const rowOf = () =>
          inspect(file, (db) =>
            db.query("SELECT id, parent_id, cwd, created_at FROM sessions WHERE id = ?").get(s1),
          );
        const created = { id: s1, parent_id: parent, cwd: "/work/S1", created_at: t0 };
        yield* withCore(
          file,
          Effect.gen(function* () {
            yield* TestClock.setTime(t0);
            yield* Sessions.create({ id: parent, cwd: "/work/P1" });
            yield* Sessions.create({ id: s1, parent, cwd: "/work/S1" });
            expect(rowOf()).toStrictEqual(created);
            yield* TestClock.adjust("1 minute");
            expect(
              yield* Effect.flip(Sessions.create({ id: s1, cwd: "/work/other" })),
            ).toStrictEqual(new SessionExists({ session: s1 }));
            expect(rowOf()).toStrictEqual(created);
          }),
        );
      }),
  );

  it.effect(
    "a Core.layer provided inside another one's scope keeps its sessions in its own file",
    () =>
      Effect.gen(function* () {
        const [outer, inner] = [yield* tempFile, yield* tempFile];
        const [a1, b1] = [sessionId("A1"), sessionId("B1")];
        yield* withCore(
          outer,
          Effect.gen(function* () {
            yield* Sessions.create({ id: a1, cwd: "/work/A1" });
            yield* withCore(inner, Sessions.create({ id: b1, cwd: "/work/B1" }));
            expect(yield* Sessions.exists(b1)).toBe(false);
          }),
        );
        const idsIn = (file: string) =>
          inspect(file, (db) => db.query("SELECT id FROM sessions").all());
        expect([idsIn(outer), idsIn(inner)]).toStrictEqual([[{ id: a1 }], [{ id: b1 }]]);
      }),
  );
});
