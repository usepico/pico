import * as Effect from "effect/Effect";
import { Sqlite } from "@usepico/sqlite";
import transcriptTables from "./migrations/0001-transcript.ts";

export const openDatabase = (dir: string) =>
  Effect.tap(Sqlite.open(`${dir}/transcript.db`, { "0001_transcript": transcriptTables }), (sql) =>
    sql.unsafe("PRAGMA secure_delete = ON"),
  );
