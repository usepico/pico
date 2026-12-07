import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { PluginData } from "@pico/plugin-api";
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
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { dev, ino } = yield* fs.stat(file);
    return { id: `${dev}:${Option.getOrElse(ino, () => file)}`, path: yield* fs.realPath(file) };
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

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

const open = (migrations: Migrations) =>
  Effect.gen(function* () {
    const dir = yield* PluginData.dir;
    const name = dir.slice(dir.lastIndexOf("/") + 1);
    const file = `${dir}/${name}.db`;
    const client = yield* Layer.build(SqliteClient.layer({ filename: file, disableWAL: true }));
    const sql = Context.get(client, SqlClient.SqlClient);
    yield* claim(file);
    for (const pragma of pragmas) yield* sql.unsafe(pragma);
    yield* migrate(migrations).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    return sql;
  });

export const Sqlite = { open };
