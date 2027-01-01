// @effect-diagnostics nodeBuiltinImport:off
import { realpathSync, statSync } from "node:fs";
import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { migrate, type Migrations } from "./migrate.ts";

// auto_vacuum takes effect only before WAL and before the first table. macOS's SQLite opens a WAL
// file at synchronous = NORMAL, which can lose committed transactions on power loss.
const pragmas = [
  "PRAGMA auto_vacuum = INCREMENTAL",
  "PRAGMA journal_mode = WAL",
  "PRAGMA synchronous = FULL",
  "PRAGMA foreign_keys = ON",
];

const opened = new Map<string, string>();

// SQLite gives each name of a file, a symlink or a hard link, its own -wal, so a second connection
// through another name could corrupt the database. The file's identity is its device and inode.
const identity = (file: string) =>
  Effect.sync(() => {
    const { dev, ino } = statSync(file, { bigint: true });
    return {
      id: `${dev}:${ino}`,
      path: realpathSync(file),
    };
  });

const claim = (file: string) =>
  Effect.flatMap(identity(file), ({ id, path }) =>
    Effect.acquireRelease(
      Effect.suspend(() => {
        const first = opened.get(id);
        return first === undefined
          ? Effect.sync(() => void opened.set(id, path))
          : Effect.die(
              new Error(
                `${first} is already open in this process; Sqlite.open opens a plugin's database once, in setup`,
              ),
            );
      }),
      () => Effect.sync(() => void opened.delete(id)),
    ),
  );

// Call it once per file, in setup, and pass a file, not :memory:: it dies when the file is already
// open in this process.
const open = (file: string, migrations: Migrations) =>
  Effect.gen(function* () {
    const client = yield* Layer.build(SqliteClient.layer({ filename: file, disableWAL: true }));
    const sql = Context.get(client, SqlClient.SqlClient);
    yield* claim(file);
    for (const pragma of pragmas) yield* sql.unsafe(pragma);
    yield* migrate(migrations).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    return sql;
  });

export const Sqlite = { open };
