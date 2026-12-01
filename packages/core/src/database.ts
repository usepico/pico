import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { migrate, rejectNewer } from "./migrate.ts";

// auto_vacuum takes effect only before WAL and before the first table. macOS's SQLite opens a WAL
// file at synchronous = NORMAL, which can lose committed transactions on power loss.
const pragmas = [
  "PRAGMA auto_vacuum = INCREMENTAL",
  "PRAGMA journal_mode = WAL",
  "PRAGMA synchronous = FULL",
  "PRAGMA foreign_keys = ON",
  "PRAGMA secure_delete = ON",
];

const open = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* rejectNewer;
  for (const pragma of pragmas) yield* sql.unsafe(pragma);
  yield* migrate;
  yield* rejectNewer;
});

export const database = (filename: string) =>
  Layer.effectDiscard(open).pipe(
    Layer.provideMerge(SqliteClient.layer({ filename, disableWAL: true })),
  );
