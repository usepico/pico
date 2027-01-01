import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { Sqlite } from "@usepico/sqlite";

const notes = {
  "0001_notes": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL) STRICT`;
    yield* sql`INSERT INTO notes (text) VALUES ('first')`;
  }),
};

const opened = (dir: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const sql = yield* Sqlite.open(`${dir}/notes.db`, notes);
      const rows = yield* sql<{ readonly text: string }>`SELECT text FROM notes`;
      const pragmas = yield* Effect.forEach(["foreign_keys", "synchronous"], (name) =>
        sql.unsafe(`PRAGMA ${name}`),
      );
      return { rows, pragmas: pragmas.flat() };
    }),
  );

describe("Sqlite.open", () => {
  it.effect(
    "opens the file it is given in WAL with foreign keys on, and runs each migration once",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = `${yield* fs.makeTempDirectoryScoped()}/notes`;
        yield* fs.makeDirectory(dir);
        const first = yield* opened(dir);
        const second = yield* opened(dir);
        expect(first).toEqual({
          rows: [{ text: "first" }],
          pragmas: [{ foreign_keys: 1 }, { synchronous: 2 }],
        });
        expect(second).toEqual(first);
        const db = new Database(`${dir}/notes.db`, { readonly: true });
        const pragmas = ["journal_mode", "auto_vacuum"].map((name) =>
          db.query(`PRAGMA ${name}`).get(),
        );
        const migrations = db.query("SELECT migration_id, name FROM effect_sql_migrations").all();
        db.close();
        expect(pragmas).toEqual([{ journal_mode: "wal" }, { auto_vacuum: 2 }]);
        expect(migrations).toEqual([{ migration_id: 1, name: "notes" }]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect(
    "refuses a second open of the same file while the first is open, also through a symlink or a hard link",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const temp = yield* fs.makeTempDirectoryScoped();
        const dir = `${temp}/real/notes`;
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.symlink(`${temp}/real`, `${temp}/alias`);
        yield* opened(dir);
        yield* fs.makeDirectory(`${temp}/linked/notes`, { recursive: true });
        yield* fs.link(`${dir}/notes.db`, `${temp}/linked/notes/notes.db`);
        const openIn = (at: string) => Sqlite.open(`${at}/notes.db`, notes);
        const all = Effect.gen(function* () {
          const first = yield* openIn(dir);
          const same = yield* Effect.exit(openIn(dir));
          const alias = yield* Effect.exit(openIn(`${temp}/alias/notes`));
          const linked = yield* Effect.exit(openIn(`${temp}/linked/notes`));
          const rows = yield* first<{ readonly text: string }>`SELECT text FROM notes`;
          return { refused: [same, alias, linked], rows };
        }).pipe(Effect.scoped);
        const { refused, rows } = yield* all;
        for (const exit of refused)
          expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(
            `${yield* fs.realPath(dir)}/notes.db is already open in this process`,
          );
        expect(rows).toEqual([{ text: "first" }]);
        expect((yield* opened(dir)).rows).toEqual([{ text: "first" }]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect("dies, naming the file, when the file to claim does not exist", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(Effect.scoped(Sqlite.open(":memory:", notes)));
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(":memory:");
    }),
  );
});
