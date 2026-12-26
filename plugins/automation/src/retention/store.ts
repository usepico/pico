import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { Atomically, Open } from "../store.ts";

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
    // Answers the executions to delete under the cutoff, which it saves for good.
    expire: (cutoff: number) =>
      atomically(
        Effect.andThen(
          sql`
            INSERT INTO retention (id, cutoff) VALUES (1, ${cutoff})
            ON CONFLICT (id) DO UPDATE SET cutoff = max(cutoff, excluded.cutoff)
          `,
          sql<Open>`SELECT id, automation FROM executions WHERE ${isOver(cutoff)}`,
        ),
      ),
    // Whether an execution started at that time may have been deleted.
    isExpired: (time: number) =>
      Effect.orDie(
        Effect.map(sql`SELECT 1 FROM retention WHERE cutoff >= ${time}`, (rows) => rows.length > 0),
      ),
    // Looks again whether it is over: a body may have used it since.
    remove: (id: string, cutoff: number, more: Effect.Effect<void, unknown>) =>
      atomically(
        Effect.flatMap(
          sql`DELETE FROM executions WHERE id = ${id} AND ${isOver(cutoff)} RETURNING id`,
          (rows) => (rows.length > 0 ? more : Effect.void),
        ),
      ),
  };
};
