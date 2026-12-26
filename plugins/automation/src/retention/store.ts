import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { Atomically, Open } from "../store.ts";
import { timeOf } from "./id-time.ts";

export const retentionStore = (sql: SqlClient.SqlClient, atomically: Atomically) => {
  // Whether an execution ended before the cutoff, with each one it used and each one that used it: an
  // open user replays and needs what it used, and what still runs wakes its users when it ends.
  const isOver = (cutoff: number) => sql`
    ended < ${cutoff} AND NOT EXISTS (
      SELECT 1 FROM executions AS other WHERE coalesce(other.ended, ${cutoff}) >= ${cutoff}
      AND other.id IN (
        SELECT used FROM uses WHERE user = executions.id
        UNION SELECT user FROM uses WHERE used = executions.id
      )
    )
  `;
  return {
    old: (cutoff: number) =>
      Effect.orDie(sql<Open>`SELECT id, automation FROM executions WHERE ${isOver(cutoff)}`),
    // Whether an execution with an id made at that time may have been deleted.
    isExpired: (time: number) =>
      Effect.orDie(
        Effect.map(
          sql`SELECT 1 FROM retention WHERE newest_deleted >= ${time}`,
          (rows) => rows.length > 0,
        ),
      ),
    // Looks again whether it is over: a body may have used it since.
    remove: (id: string, cutoff: number, more: Effect.Effect<void, unknown>) =>
      atomically(
        Effect.gen(function* () {
          const [deleted] = yield* sql<{ readonly ended: number }>`
            DELETE FROM executions WHERE id = ${id} AND ${isOver(cutoff)} RETURNING ended
          `;
          if (deleted === undefined) return;
          yield* more;
          yield* sql`
            INSERT INTO retention (id, newest_deleted)
            VALUES (1, ${Math.max(deleted.ended, timeOf(id))})
            ON CONFLICT (id) DO UPDATE
            SET newest_deleted = max(newest_deleted, excluded.newest_deleted)
          `;
        }),
      ),
  };
};
