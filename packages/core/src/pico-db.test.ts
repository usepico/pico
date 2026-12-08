import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Scheduler from "effect/Scheduler";
import * as TestClock from "effect/testing/TestClock";
import * as Stream from "effect/Stream";
import * as Core from "@pico/core";
import {
  Entry,
  InputId,
  Seq,
  SessionExists,
  SessionId,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { S1 } from "@pico/plugin-api/testing";
import { t0, ulid, sessionId, input, inputEntry, inputsOf, tempFile } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";
import { held } from "../test/scripted.ts";

const withCore = <A, E>(file: string, body: Effect.Effect<A, E, Sessions | Transcript>) =>
  Effect.provide(body, probe({ database: file, plugins: held }));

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

const decodeEntry = Schema.decodeUnknownSync(Entry);
const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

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
            yield* Sessions.interrupt(s1);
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
              name: "entries_run_marks",
              tbl_name: "entries",
              sql: "CREATE INDEX entries_run_marks ON entries (session_id, seq) WHERE kind IN ('run-start', 'run-end')",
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
      const s1 = SessionId.make(S1.session.id);
      const rows = S1.entries.map(({ seq, kind, data }, i) => ({
        seq,
        session: s1,
        at: t0 + i * 1000,
        kind,
        data,
      }));
      const entries = rows.map((row) => decodeEntry({ ...row, data: parseJson(row.data) }));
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
          yield* Sessions.create({ id: s1, cwd: S1.session.cwd });
          plant(file, rows);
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
            expect(inputsOf(yield* Transcript.read(s1))).toStrictEqual(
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
            expect(yield* Transcript.read(s1, { order: "asc", limit: 1 })).toStrictEqual([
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

  it.effect(
    "a row that does not decode makes a tail die with a CorruptEntry naming its session and seq, before any row of its page",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const [s1, s2] = [sessionId("S1"), sessionId("S2")];
        yield* withCore(
          file,
          Effect.gen(function* () {
            for (const session of [s1, s2]) yield* Sessions.create({ id: session, cwd: "/w" });
            yield* Sessions.send(s1, input("N1", "Hi"));
            yield* Sessions.send(s2, input("N2", "Hi"));
            const [planted] = plant(file, [
              { seq: null, session: s2, kind: "run-end", data: '{"_tag":"Failed"}', at: 0 },
            ]);
            const last = yield* Sessions.send(s1, input("N3", "Hi again"));
            const received: Array<Seq> = [];
            const defect = yield* defectOf(
              Stream.runForEach(
                Stream.takeUntil(Transcript.tail(Seq.make(0)), (entry) => entry.seq === last),
                (entry) => Effect.sync(() => received.push(entry.seq)),
              ),
            );
            expect(defect).toMatchObject({ _tag: "CorruptEntry", session: s2, seq: planted });
            expect(received).toStrictEqual([]);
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
                data: `{"id":"${ulid("N1")}","from":"test/probe","text":"Is the printer back?"}`,
                created_at: t0 + 5000,
              },
              {
                seq: sent + 1,
                session_id: s1,
                kind: "run-start",
                data: "{}",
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
