import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scheduler from "effect/Scheduler";
import * as TestClock from "effect/testing/TestClock";
import * as Core from "@pico/core";
import {
  Entry,
  InputId,
  ParentNotFound,
  PluginId,
  type Seq,
  SessionExists,
  SessionId,
  SessionNotFound,
  Sessions,
  Transcript,
} from "@pico/plugin-api";

const t0 = 1767225600000;
const sentBy = PluginId.make("pico/core");

const ulid = (tag: string) => `01J${tag.padStart(23, "0")}`;
const sessionId = (tag: string) => SessionId.make(ulid(tag));
const input = (tag: string, text: string) => ({ id: InputId.make(ulid(tag)), text });
const inputEntry = (
  seq: Seq,
  session: SessionId,
  at: number,
  tag: string,
  text: string,
): Entry => ({
  seq,
  session,
  at,
  kind: "input",
  data: { ...input(tag, text), from: sentBy },
});

const contract = (name: string, layer: Layer.Layer<Sessions | Transcript, unknown>) =>
  describe(name, () => {
    const test = <A, E>(title: string, body: Effect.Effect<A, E, Sessions | Transcript>) =>
      it.effect(title, () => Effect.provide(body, layer));

    test(
      "sent inputs read back as input entries in seq order, at the Clock's time of the send",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        yield* Sessions.create({ id: s1, cwd: "/home/ada/.pico/work/S1" });
        yield* TestClock.setTime(t0);
        const first = yield* Sessions.send(s1, input("N1", "The office printer stopped. Why?"));
        yield* TestClock.adjust("2 seconds");
        const second = yield* Sessions.send(s1, input("N2", "Here is its admin page."));
        expect(second).toBeGreaterThan(first);
        expect(yield* Transcript.read(s1)).toStrictEqual([
          inputEntry(first, s1, t0, "N1", "The office printer stopped. Why?"),
          inputEntry(second, s1, t0 + 2000, "N2", "Here is its admin page."),
        ]);
      }),
    );

    test(
      "a created session exists, and one never created or since deleted does not",
      Effect.gen(function* () {
        yield* Sessions.create({ id: sessionId("S1"), cwd: "/work/S1" });
        expect(yield* Sessions.exists(sessionId("S1"))).toBe(true);
        expect(yield* Sessions.exists(sessionId("S2"))).toBe(false);
        yield* Sessions.delete(sessionId("S1"));
        expect(yield* Sessions.exists(sessionId("S1"))).toBe(false);
      }),
    );

    test(
      "creating a session whose id exists fails with SessionExists and keeps the first session's entries",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        const sent = yield* Sessions.send(s1, input("N1", "Hi"));
        expect(yield* Effect.flip(Sessions.create({ id: s1, cwd: "/work/other" }))).toStrictEqual(
          new SessionExists({ session: s1 }),
        );
        expect(yield* Transcript.read(s1)).toStrictEqual([inputEntry(sent, s1, 0, "N1", "Hi")]);
      }),
    );

    test(
      "two creates of one id at once create it once and fail the other with SessionExists, even when their fibers yield after every step",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        const outcomes = yield* Effect.forEach(
          ["/work/one", "/work/two"],
          (cwd) =>
            Effect.match(Sessions.create({ id: s1, cwd }), {
              onFailure: (error) => error,
              onSuccess: () => "created" as const,
            }),
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
        expect(outcomes.filter((outcome) => outcome === "created")).toHaveLength(1);
        expect(outcomes.filter((outcome) => outcome !== "created")).toStrictEqual([
          new SessionExists({ session: s1 }),
        ]);
        expect(yield* Sessions.exists(s1)).toBe(true);
      }),
    );

    test(
      "creating a session under a parent that does not exist fails with ParentNotFound and creates nothing",
      Effect.gen(function* () {
        const [child, missing] = [sessionId("C1"), sessionId("P1")];
        expect(
          yield* Effect.flip(Sessions.create({ id: child, parent: missing, cwd: "/work/C1" })),
        ).toStrictEqual(new ParentNotFound({ session: child, parent: missing }));
        expect(yield* Sessions.exists(child)).toBe(false);
      }),
    );

    test(
      "sending to a session that was never created fails with SessionNotFound and writes nothing",
      Effect.gen(function* () {
        const missing = sessionId("G");
        expect(yield* Effect.flip(Sessions.send(missing, input("N1", "Hi")))).toStrictEqual(
          new SessionNotFound({ session: missing }),
        );
        expect(yield* Transcript.read(missing)).toStrictEqual([]);
      }),
    );

    test(
      "sending to a session after it is deleted fails with SessionNotFound",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        yield* Sessions.send(s1, input("N1", "Hi"));
        yield* Sessions.delete(s1);
        expect(yield* Effect.flip(Sessions.send(s1, input("N2", "Hi again")))).toStrictEqual(
          new SessionNotFound({ session: s1 }),
        );
      }),
    );

    test(
      "seq increases strictly across sessions",
      Effect.gen(function* () {
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* Sessions.create({ id: a, cwd: "/w/a" });
        yield* Sessions.create({ id: b, cwd: "/w/b" });
        const first = yield* Sessions.send(a, input("N1", "Hi"));
        const second = yield* Sessions.send(b, input("N1", "Hi"));
        const third = yield* Sessions.send(a, input("N2", "Hi again"));
        expect(second).toBeGreaterThan(first);
        expect(third).toBeGreaterThan(second);
      }),
    );

    test(
      "seq is not reused after deleting the session that holds the newest entries",
      Effect.gen(function* () {
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* Sessions.create({ id: a, cwd: "/w/a" });
        yield* Sessions.create({ id: b, cwd: "/w/b" });
        yield* Sessions.send(a, input("N1", "Hi"));
        const newest = yield* Sessions.send(b, input("N1", "Hi"));
        yield* Sessions.delete(b);
        expect(yield* Sessions.send(a, input("N2", "Hi again"))).toBeGreaterThan(newest);
      }),
    );

    test(
      "an input whose id the session already has returns the first seq and adds nothing",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        const first = yield* Sessions.send(s1, input("N1", "Why is it offline?"));
        const again = yield* Sessions.send(s1, input("N1", "Different text"));
        const other = yield* Sessions.send(s1, input("N2", "Why is it offline?"));
        expect(again).toBe(first);
        expect(other).toBeGreaterThan(first);
        expect(yield* Transcript.read(s1)).toStrictEqual([
          inputEntry(first, s1, 0, "N1", "Why is it offline?"),
          inputEntry(other, s1, 0, "N2", "Why is it offline?"),
        ]);
      }),
    );

    test(
      "two sends of one input at once write it once, even when their fibers yield after every step",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        const [first, second] = yield* Effect.all(
          [
            Sessions.send(s1, input("N1", "Is the printer back?")),
            Sessions.send(s1, input("N1", "Is the printer back yet?")),
          ],
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
        expect(second).toBe(first);
        expect((yield* Transcript.read(s1)).map((entry) => entry.seq)).toStrictEqual([first]);
      }),
    );

    test(
      "an input id another session already has is a new input in this session",
      Effect.gen(function* () {
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* Sessions.create({ id: a, cwd: "/w/a" });
        yield* Sessions.create({ id: b, cwd: "/w/b" });
        const inA = yield* Sessions.send(a, input("N1", "Hi"));
        const inB = yield* Sessions.send(b, input("N1", "Hi"));
        expect(inB).toBeGreaterThan(inA);
        expect((yield* Transcript.read(b)).map((entry) => entry.seq)).toStrictEqual([inB]);
      }),
    );

    test(
      "read returns the entries after a seq, up to a limit, in seq order",
      Effect.gen(function* () {
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* Sessions.create({ id: a, cwd: "/w/a" });
        yield* Sessions.create({ id: b, cwd: "/w/b" });
        const sendToBoth = Effect.fnUntraced(function* (tag: string) {
          const seq = yield* Sessions.send(a, input(tag, "Hi"));
          yield* Sessions.send(b, input(tag, "Hi"));
          return inputEntry(seq, a, 0, tag, "Hi");
        });
        const first = yield* sendToBoth("N1");
        const second = yield* sendToBoth("N2");
        const third = yield* sendToBoth("N3");
        const fourth = yield* sendToBoth("N4");
        const fifth = yield* sendToBoth("N5");
        expect(yield* Transcript.read(a)).toStrictEqual([first, second, third, fourth, fifth]);
        expect(yield* Transcript.read(a, { after: second.seq })).toStrictEqual([
          third,
          fourth,
          fifth,
        ]);
        expect(yield* Transcript.read(a, { limit: 2 })).toStrictEqual([first, second]);
        expect(yield* Transcript.read(a, { after: first.seq, limit: 2 })).toStrictEqual([
          second,
          third,
        ]);
        expect(yield* Transcript.read(a, { after: fifth.seq })).toStrictEqual([]);
      }),
    );

    test(
      "reading a session that does not exist returns no entries",
      Effect.gen(function* () {
        expect(yield* Transcript.read(sessionId("G"))).toStrictEqual([]);
      }),
    );

    test(
      "deleting a session removes it, its descendants and their entries, and no other session",
      Effect.gen(function* () {
        const root = sessionId("R");
        const child = sessionId("R1");
        const grandchild = sessionId("R11");
        const other = sessionId("X");
        yield* Sessions.create({ id: root, cwd: "/w/r" });
        yield* Sessions.create({ id: child, parent: root, cwd: "/w/r1" });
        yield* Sessions.create({ id: grandchild, parent: child, cwd: "/w/r11" });
        yield* Sessions.create({ id: other, cwd: "/w/o" });
        for (const session of [root, child, grandchild, other]) {
          yield* Sessions.send(session, input("N1", "Hi"));
        }
        const kept = yield* Transcript.read(other);
        yield* Sessions.delete(root);
        for (const session of [root, child, grandchild]) {
          expect(yield* Sessions.exists(session)).toBe(false);
          expect(yield* Transcript.read(session)).toStrictEqual([]);
        }
        expect(yield* Sessions.exists(other)).toBe(true);
        expect(yield* Transcript.read(other)).toStrictEqual(kept);
        yield* Sessions.delete(sessionId("G"));
        expect(yield* Transcript.read(other)).toStrictEqual(kept);
      }),
    );
  });

const tempFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return `${yield* fs.makeTempDirectoryScoped()}/pico.db`;
}).pipe(Effect.provide(BunFileSystem.layer));

contract(
  "Core.layer over a pico.db file",
  Layer.unwrap(Effect.map(tempFile, (database) => Core.layer({ database }))),
);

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
