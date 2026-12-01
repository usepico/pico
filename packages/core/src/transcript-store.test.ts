import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scheduler from "effect/Scheduler";
import * as TestClock from "effect/testing/TestClock";
import { type Appended, type Input, TranscriptStore } from "@pico/core";
import {
  ActionResult,
  type Entry,
  InputId,
  ModelResult,
  PluginId,
  Seq,
  SessionId,
} from "@pico/plugin-api";

const t0 = 1767225600000;
const chat = PluginId.make("pico/chat");
const runStart: Appended = { kind: "run-start", data: {} };
const done: Appended = { kind: "run-end", data: { _tag: "Done" } };
const model = { provider: "anthropic", model: "claude-sonnet-4.5", effort: "high" };
const usage = { input: 12, output: 240, cacheRead: 18000, cacheWrite: 900 };

const reply = (seen: Seq, content: ReadonlyArray<unknown>): Appended => ({
  kind: "model-result",
  data: Schema.decodeUnknownSync(ModelResult)({
    _tag: "Reply",
    model,
    seen,
    content,
    stop: "end",
    usage,
  }),
});

const failed = (seen: Seq, error: unknown): Appended => ({
  kind: "model-result",
  data: Schema.decodeUnknownSync(ModelResult)({ _tag: "Error", model, seen, error }),
});

const result = (data: unknown): Appended => ({
  kind: "action-result",
  data: Schema.decodeUnknownSync(ActionResult)(data),
});

const ulid = (tag: string) => `01J${tag.padStart(23, "0")}`;
const sessionId = (tag: string) => SessionId.make(ulid(tag));
const input = (tag: string, text: string): Input => ({
  id: InputId.make(ulid(tag)),
  from: chat,
  text,
});

// @ts-expect-error an input enters only through appendInput, which keeps it idempotent
export const inputThroughAppend: Appended = { kind: "input", data: input("N1", "Hi") };

const appendS1 = (session: SessionId) =>
  Effect.gen(function* () {
    const store = yield* TranscriptStore;
    yield* TestClock.setTime(t0);
    const written: Array<Entry> = [];
    const last = () => written.at(-1)?.seq ?? Seq.make(0);
    const send = Effect.fnUntraced(function* (data: Input) {
      const seq = yield* store.appendInput(session, data);
      written.push({ seq, session, at: t0, kind: "input", data });
    });
    const append = Effect.fnUntraced(function* (entry: Appended) {
      const { seq } = yield* store.append(session, entry);
      written.push({ ...entry, seq, session, at: t0 });
    });
    yield* send(input("N1", "The office printer stopped printing. Why?"));
    yield* append(runStart);
    yield* append(
      reply(last(), [
        { type: "thinking", text: "Check the print queue first." },
        { type: "call", id: "c1", action: "bash", input: { command: "lpstat -p" } },
      ]),
    );
    yield* append(
      result({
        _tag: "Direct",
        call: "c1",
        outcome: {
          _tag: "Success",
          output: {
            exitCode: 0,
            stdout: "printer Office_Laser disabled - unable to connect to printer",
          },
        },
      }),
    );
    yield* append(
      reply(last(), [
        { type: "text", text: "The queue disabled the printer; it cannot connect to it." },
      ]),
    );
    yield* append(done);
    yield* send(input("N2", "Here is its admin page. Please fix it."));
    yield* append(runStart);
    yield* append(
      reply(last(), [
        {
          type: "call",
          id: "c2",
          action: "repl",
          input: { code: "await pico.call('read', {path: 'cups.log'})" },
        },
      ]),
    );
    yield* append(
      result({
        _tag: "Nested",
        call: "c2/1",
        parent: "c2",
        action: "read",
        input: { path: "cups.log" },
        outcome: { _tag: "Success", output: { text: "connection refused", lines: 1 } },
      }),
    );
    yield* append(
      result({
        _tag: "Direct",
        call: "c2",
        outcome: { _tag: "Success", output: { stdout: "connection refused" } },
      }),
    );
    yield* append(
      failed(last(), { _tag: "Transient", message: "429 Too Many Requests", after: 2000 }),
    );
    yield* append(
      reply(last(), [
        { type: "call", id: "c3", action: "bash", input: { command: "cupsenable Office_Laser" } },
      ]),
    );
    yield* append({ kind: "resume", data: {} });
    yield* append(
      result({
        _tag: "Direct",
        call: "c3",
        outcome: {
          _tag: "Failure",
          code: "interrupted",
          message: "pico restarted while this ran; it may or may not have taken effect",
        },
      }),
    );
    yield* append(reply(last(), [{ type: "text", text: "The printer refuses connections." }]));
    yield* append(done);
    return written;
  });

const contract = (name: string, store: Layer.Layer<TranscriptStore, unknown>) =>
  describe(name, () => {
    const test = <A, E>(title: string, body: Effect.Effect<A, E, TranscriptStore>) =>
      it.effect(title, () => Effect.provide(body, store));

    test(
      "appends the 17 entries of S1 and reads them back equal, in seq order",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const s1 = sessionId("S1");
        yield* store.createSession({ id: s1, cwd: "/home/ada/.pico/work/S1" });
        const written = yield* appendS1(s1);
        expect(written.map((entry) => entry.kind)).toStrictEqual([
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
        expect(yield* store.read(s1)).toStrictEqual(written);
      }),
    );

    test(
      "creates a session that then exists, and a session never created does not",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        yield* store.createSession({ id: sessionId("S1"), cwd: "/work/S1" });
        expect(yield* store.sessionExists(sessionId("S1"))).toBe(true);
        expect(yield* store.sessionExists(sessionId("S2"))).toBe(false);
      }),
    );

    test(
      "creating a session whose id exists fails with SessionExists and keeps the first",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const s1 = sessionId("S1");
        yield* store.createSession({ id: s1, cwd: "/work/S1" });
        const first = yield* store.append(s1, runStart);
        const error = yield* Effect.flip(store.createSession({ id: s1, cwd: "/work/other" }));
        expect(error).toMatchObject({ _tag: "SessionExists", session: s1 });
        expect(yield* store.read(s1)).toStrictEqual([first]);
      }),
    );

    test(
      "creating a child of a missing parent fails with ParentNotFound and creates nothing",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const child = sessionId("S2");
        const parent = sessionId("S1");
        const error = yield* Effect.flip(store.createSession({ id: child, parent, cwd: "/w" }));
        expect(error).toMatchObject({ _tag: "ParentNotFound", session: child, parent });
        expect(yield* store.sessionExists(child)).toBe(false);
      }),
    );

    test(
      "seq increases strictly across sessions, and at is the Clock's time of the append",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* store.createSession({ id: a, cwd: "/w/a" });
        yield* store.createSession({ id: b, cwd: "/w/b" });
        yield* TestClock.setTime(t0);
        const first = yield* store.append(a, runStart);
        yield* TestClock.adjust("2 seconds");
        const second = yield* store.append(b, runStart);
        const third = yield* store.append(a, done);
        expect(second.seq).toBeGreaterThan(first.seq);
        expect(third.seq).toBeGreaterThan(second.seq);
        expect([first.at, second.at, third.at]).toStrictEqual([t0, t0 + 2000, t0 + 2000]);
        expect([first.session, second.session, third.session]).toStrictEqual([a, b, a]);
      }),
    );

    test(
      "seq is not reused after deleting the session that holds the newest entries",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* store.createSession({ id: a, cwd: "/w/a" });
        yield* store.createSession({ id: b, cwd: "/w/b" });
        yield* store.append(a, runStart);
        const newest = yield* store.append(b, runStart);
        yield* store.deleteSession(b);
        const next = yield* store.append(a, done);
        expect(next.seq).toBeGreaterThan(newest.seq);
      }),
    );

    test(
      "appending to a missing session fails with SessionNotFound",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const ghost = sessionId("G");
        const appended = yield* Effect.flip(store.append(ghost, runStart));
        const sent = yield* Effect.flip(store.appendInput(ghost, input("N1", "Hello?")));
        expect(appended).toMatchObject({ _tag: "SessionNotFound", session: ghost });
        expect(sent).toMatchObject({ _tag: "SessionNotFound", session: ghost });
      }),
    );

    test(
      "an entry that does not match the Entry schema is rejected and nothing is written",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const s1 = sessionId("S1");
        yield* store.createSession({ id: s1, cwd: "/work/S1" });
        const broken: Appended = {
          kind: "model-result",
          data: {
            _tag: "Reply",
            model,
            seen: Seq.make(1),
            content: [],
            stop: "end",
            usage: { ...usage, input: Number.NaN },
          },
        };
        const error = yield* Effect.flip(store.append(s1, broken));
        expect(error._tag).toBe("SchemaError");
        expect(yield* store.read(s1)).toStrictEqual([]);
      }),
    );

    test(
      "an input whose id the session already has returns the first seq and adds nothing",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const s1 = sessionId("S1");
        yield* store.createSession({ id: s1, cwd: "/work/S1" });
        const first = yield* store.appendInput(s1, input("N1", "Why is it offline?"));
        const started = yield* store.append(s1, runStart);
        const again = yield* store.appendInput(s1, input("N1", "Different text"));
        const other = yield* store.appendInput(s1, input("N2", "Why is it offline?"));
        expect(again).toBe(first);
        expect(other).toBeGreaterThan(started.seq);
        const entries = yield* store.read(s1);
        expect(entries.map((entry) => [entry.seq, entry.kind, entry.data])).toStrictEqual([
          [first, "input", input("N1", "Why is it offline?")],
          [started.seq, "run-start", {}],
          [other, "input", input("N2", "Why is it offline?")],
        ]);
      }),
    );

    test(
      "two sends of one input at once write it once, even when their fibers yield after every step",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const s1 = sessionId("S1");
        yield* store.createSession({ id: s1, cwd: "/work/S1" });
        const [first, second] = yield* Effect.all(
          [
            store.appendInput(s1, input("N1", "Is the printer back?")),
            store.appendInput(s1, input("N1", "Is the printer back yet?")),
          ],
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
        expect(second).toBe(first);
        expect((yield* store.read(s1)).map((entry) => entry.seq)).toStrictEqual([first]);
      }),
    );

    test(
      "an input id another session already has is a new input in this session",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* store.createSession({ id: a, cwd: "/w/a" });
        yield* store.createSession({ id: b, cwd: "/w/b" });
        const inA = yield* store.appendInput(a, input("N1", "Hi"));
        const inB = yield* store.appendInput(b, input("N1", "Hi"));
        expect(inB).toBeGreaterThan(inA);
        expect((yield* store.read(b)).map((entry) => entry.seq)).toStrictEqual([inB]);
      }),
    );

    test(
      "read returns the entries after a seq, up to a limit, in seq order",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* store.createSession({ id: a, cwd: "/w/a" });
        yield* store.createSession({ id: b, cwd: "/w/b" });
        const appendToBoth = (entry: Appended) =>
          Effect.tap(store.append(a, entry), () => store.append(b, runStart));
        const first = yield* appendToBoth(runStart);
        const second = yield* appendToBoth(done);
        const third = yield* appendToBoth(runStart);
        const fourth = yield* appendToBoth(done);
        const fifth = yield* appendToBoth(runStart);
        expect(yield* store.read(a)).toStrictEqual([first, second, third, fourth, fifth]);
        expect(yield* store.read(a, { after: second.seq })).toStrictEqual([third, fourth, fifth]);
        expect(yield* store.read(a, { limit: 2 })).toStrictEqual([first, second]);
        expect(yield* store.read(a, { after: first.seq, limit: 2 })).toStrictEqual([second, third]);
        expect(yield* store.read(a, { after: fifth.seq })).toStrictEqual([]);
      }),
    );

    test(
      "reading a session that does not exist returns no entries",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        expect(yield* store.read(sessionId("G"))).toStrictEqual([]);
      }),
    );

    test(
      "deleting a session removes it, its descendants and their entries, and no other session",
      Effect.gen(function* () {
        const store = yield* TranscriptStore;
        const root = sessionId("R");
        const child = sessionId("R1");
        const grandchild = sessionId("R11");
        const other = sessionId("X");
        yield* store.createSession({ id: root, cwd: "/w/r" });
        yield* store.createSession({ id: child, parent: root, cwd: "/w/r1" });
        yield* store.createSession({ id: grandchild, parent: child, cwd: "/w/r11" });
        yield* store.createSession({ id: other, cwd: "/w/o" });
        for (const session of [root, child, grandchild, other]) {
          yield* store.appendInput(session, input("N1", "Hi"));
          yield* store.append(session, runStart);
        }
        const kept = yield* store.read(other);
        yield* store.deleteSession(root);
        for (const session of [root, child, grandchild]) {
          expect(yield* store.sessionExists(session)).toBe(false);
          expect(yield* store.read(session)).toStrictEqual([]);
        }
        expect(yield* store.sessionExists(other)).toBe(true);
        expect(yield* store.read(other)).toStrictEqual(kept);
        yield* store.deleteSession(sessionId("G"));
        expect(yield* store.read(other)).toStrictEqual(kept);
      }),
    );
  });

const tempFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return `${yield* fs.makeTempDirectoryScoped()}/pico.db`;
}).pipe(Effect.provide(BunFileSystem.layer));

contract(
  "TranscriptStore over a pico.db file",
  Layer.unwrap(Effect.map(tempFile, TranscriptStore.layer)),
);

const withStore = <A, E>(file: string, body: Effect.Effect<A, E, TranscriptStore>) =>
  Effect.provide(body, TranscriptStore.layer(file));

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

const plant = (file: string, row: string) =>
  inspect(
    file,
    (db) =>
      db
        .query<{ seq: number }, []>(
          `INSERT INTO entries (seq, session_id, kind, data, created_at) VALUES ${row} RETURNING seq`,
        )
        .get()?.seq,
    { readonly: false },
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

describe("pico.db", () => {
  it.effect(
    "a new file holds the schema of design section 6, and opening it again changes nothing",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const s1 = sessionId("S1");
        const appended = yield* withStore(
          file,
          Effect.gen(function* () {
            const store = yield* TranscriptStore;
            yield* store.createSession({ id: s1, cwd: "/work/S1" });
            return yield* store.append(s1, runStart);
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
        const reread = yield* withStore(
          file,
          Effect.flatMap(TranscriptStore, (store) => store.read(s1)),
        );
        expect(reread).toStrictEqual([appended]);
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
        const error = yield* Effect.flip(withStore(file, Effect.void));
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
        const [opened] = yield* Effect.all([Effect.flip(withStore(file, Effect.void)), newerPico], {
          concurrency: "unbounded",
        }).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
        expect(opened).toMatchObject({ _tag: "DatabaseTooNew", migration: 2, newest: 1 });
      }),
  );

  it.effect("a read without after returns every entry of the session, one at seq 0 included", () =>
    Effect.gen(function* () {
      const file = yield* tempFile;
      const s1 = sessionId("S1");
      yield* withStore(
        file,
        Effect.gen(function* () {
          const store = yield* TranscriptStore;
          yield* store.createSession({ id: s1, cwd: "/work/S1" });
          plant(file, `(0, '${s1}', 'run-start', '{}', ${t0})`);
          const ended = yield* store.append(s1, done);
          expect(yield* store.read(s1)).toStrictEqual([
            { seq: 0, session: s1, at: t0, kind: "run-start", data: {} },
            ended,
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
        const entries: ReadonlyArray<Appended> = [runStart, { kind: "resume", data: {} }, done];
        yield* withStore(
          file,
          Effect.gen(function* () {
            const store = yield* TranscriptStore;
            yield* store.createSession({ id: s1, cwd: "/work/S1" });
            const written = yield* Effect.forEach(entries, (entry) => store.append(s1, entry));
            // SQLite reads through this covering index when the query has no ORDER BY: kind order.
            inspect(
              file,
              (db) =>
                db.run("CREATE INDEX by_kind ON entries (session_id, kind, data, created_at)"),
              { readonly: false },
            );
            expect(yield* store.read(s1)).toStrictEqual(written);
          }),
        );
      }),
  );

  it.effect(
    "a read fails with CorruptEntry, naming the session and the seq of a row that does not decode",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const [s1, s2, s3] = [sessionId("S1"), sessionId("S2"), sessionId("S3")];
        yield* withStore(
          file,
          Effect.gen(function* () {
            const store = yield* TranscriptStore;
            yield* store.createSession({ id: s1, cwd: "/work/S1" });
            yield* store.createSession({ id: s2, cwd: "/work/S2" });
            yield* store.createSession({ id: s3, cwd: "/work/S3" });
            const before = yield* store.append(s1, runStart);
            const planted = plant(file, `(NULL, '${s1}', 'run-end', '{"_tag":"Failed"}', 0)`);
            yield* store.append(s1, done);
            plant(file, `(-1, '${s2}', 'run-start', '{}', 0)`);
            plant(file, `(${Number.MIN_SAFE_INTEGER - 1}, '${s3}', 'run-start', '{}', 0)`);
            expect(yield* store.read(s1, { limit: 1 })).toStrictEqual([before]);
            expect(yield* Effect.flip(store.read(s1))).toMatchObject({
              _tag: "CorruptEntry",
              session: s1,
              seq: planted,
            });
            expect(yield* Effect.flip(store.read(s2))).toMatchObject({
              _tag: "CorruptEntry",
              session: s2,
              seq: -1,
            });
            expect(yield* Effect.flip(store.read(s3))).toMatchObject({
              _tag: "CorruptEntry",
              session: s3,
              seq: Number.MIN_SAFE_INTEGER - 1,
            });
          }),
        );
      }),
  );

  it.effect("deleting a session leaves no copy of its entries' text in the file", () =>
    Effect.gen(function* () {
      const file = yield* tempFile;
      const [s1, s2] = [sessionId("S1"), sessionId("S2")];
      const secret = "the office printer's admin password is hunter2";
      yield* withStore(
        file,
        Effect.gen(function* () {
          const store = yield* TranscriptStore;
          yield* store.createSession({ id: s1, cwd: "/work/S1" });
          yield* store.createSession({ id: s2, cwd: "/work/S2" });
          yield* store.append(s1, { kind: "run-end", data: { _tag: "Failed", error: secret } });
          yield* store.append(s2, runStart);
        }),
      );
      expect(yield* copiesOnDisk(file, secret)).toBeGreaterThan(0);
      yield* withStore(
        file,
        Effect.flatMap(TranscriptStore, (store) => store.deleteSession(s1)),
      );
      expect(yield* copiesOnDisk(file, secret)).toBe(0);
    }),
  );

  it.effect("another connection reads committed sessions and entries while the store is open", () =>
    Effect.gen(function* () {
      const file = yield* tempFile;
      yield* withStore(
        file,
        Effect.gen(function* () {
          const store = yield* TranscriptStore;
          const s1 = sessionId("S1");
          yield* TestClock.setTime(t0);
          yield* store.createSession({ id: s1, cwd: "/work/S1" });
          yield* TestClock.adjust("5 seconds");
          const sent = yield* store.appendInput(s1, input("N1", "Is the printer back?"));
          const ended = yield* store.append(s1, done);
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
                data: `{"id":"${ulid("N1")}","from":"pico/chat","text":"Is the printer back?"}`,
                created_at: t0 + 5000,
              },
              {
                seq: ended.seq,
                session_id: s1,
                kind: "run-end",
                data: '{"_tag":"Done"}',
                created_at: t0 + 5000,
              },
            ],
          });
        }),
      );
    }),
  );
});
