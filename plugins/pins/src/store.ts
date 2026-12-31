import * as Effect from "effect/Effect";
import { Sqlite } from "@usepico/sqlite";
import type { SessionId } from "@usepico/transcript/api";
import tables from "./migrations/0001-pins.ts";

export const openStore = (dir: string) =>
  Effect.gen(function* () {
    const sql = yield* Sqlite.open(`${dir}/pins.db`, { "0001_pins": tables });
    return {
      list: Effect.map(
        sql<{ readonly session: SessionId }>`SELECT session FROM pins ORDER BY n`,
        (rows) => rows.map(({ session }) => session),
      ),
      add: (session: SessionId) =>
        Effect.map(
          sql`INSERT OR IGNORE INTO pins (session) VALUES (${session}) RETURNING n`,
          (rows) => rows.length > 0,
        ),
      remove: (session: SessionId) =>
        Effect.map(
          sql`DELETE FROM pins WHERE session = ${session} RETURNING n`,
          (rows) => rows.length > 0,
        ),
      keepOnly: (sessions: ReadonlyArray<SessionId>) =>
        sql`DELETE FROM pins WHERE session NOT IN (SELECT value FROM json_each(${JSON.stringify(sessions)}))`,
    };
  });
