import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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

const opened = new Set<string>();

const claim = (file: string) =>
  Effect.acquireRelease(
    Effect.suspend(() =>
      opened.has(file)
        ? Effect.die(
            new Error(
              `${file} is already open in this process; Sqlite.open opens a plugin's database once, in setup`,
            ),
          )
        : Effect.sync(() => void opened.add(file)),
    ),
    () => Effect.sync(() => void opened.delete(file)),
  );

const open = (migrations: Migrations) =>
  Effect.gen(function* () {
    const dir = yield* PluginData.dir;
    const name = dir.slice(dir.lastIndexOf("/") + 1);
    const file = `${dir}/${name}.db`;
    const client = yield* Layer.build(SqliteClient.layer({ filename: file, disableWAL: true }));
    const sql = Context.get(client, SqlClient.SqlClient);
    // SQLite reports the file it opened with every symlink resolved.
    const [opened] = yield* sql<{
      readonly file: string;
    }>`SELECT file FROM pragma_database_list WHERE name = 'main'`;
    yield* claim(opened?.file ?? file);
    for (const pragma of pragmas) yield* sql.unsafe(pragma);
    yield* migrate(migrations).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    return sql;
  });

export const Sqlite = { open };
