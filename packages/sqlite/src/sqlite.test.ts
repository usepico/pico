import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { PluginData } from "@pico/plugin-api";
import { Sqlite } from "@pico/sqlite";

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
      const sql = yield* Sqlite.open(notes);
      const rows = yield* sql<{ readonly text: string }>`SELECT text FROM notes`;
      const pragmas = yield* Effect.forEach(["foreign_keys", "synchronous"], (name) =>
        sql.unsafe(`PRAGMA ${name}`),
      );
      return { rows, pragmas: pragmas.flat() };
    }),
  ).pipe(Effect.provideService(PluginData, PluginData.of({ dir })));

describe("Sqlite.open", () => {
  it.effect("opens <dir>/<name>.db in WAL with foreign keys on, and runs each migration once", () =>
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
});
