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

const open = (migrations: Migrations) =>
  Effect.gen(function* () {
    const dir = yield* PluginData.dir;
    const name = dir.slice(dir.lastIndexOf("/") + 1);
    const client = yield* Layer.build(
      SqliteClient.layer({ filename: `${dir}/${name}.db`, disableWAL: true }),
    );
    const sql = Context.get(client, SqlClient.SqlClient);
    for (const pragma of pragmas) yield* sql.unsafe(pragma);
    yield* migrate(migrations).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    return sql;
  });

export const Sqlite = { open };
