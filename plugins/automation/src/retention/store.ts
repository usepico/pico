import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { Atomically, Open } from "../store.ts";
import { timeOf } from "./id-time.ts";
import { keys, type Wake, wakeKeys } from "../feed/wake.ts";

export const retentionStore = (sql: SqlClient.SqlClient, atomically: Atomically, wake: Wake) => {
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
    isExpired: (time: number | null) =>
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
          const children = yield* sql<
            Pick<Open, "id">
          >`SELECT id FROM executions WHERE parent = ${id}`;
          const [deleted] = yield* sql<Omit<Open, "id"> & { readonly parent: string | null }>`
            DELETE FROM executions WHERE id = ${id} AND ${isOver(cutoff)}
            RETURNING automation, parent
          `;
          if (deleted === undefined) return undefined;
          yield* more;
          const time = timeOf(id);
          if (time !== null)
            yield* sql`
              INSERT INTO retention (id, newest_deleted) VALUES (1, ${time})
              ON CONFLICT (id) DO UPDATE
              SET newest_deleted = max(newest_deleted, excluded.newest_deleted)
            `;
          return { deleted, children };
        }),
      ).pipe(
        Effect.flatMap((removed) =>
          removed === undefined
            ? Effect.void
            : wake([
                ...wakeKeys.execution({ id, ...removed.deleted }),
                ...removed.children.map((child) => keys.execution(child.id)),
              ]),
        ),
      ),
  };
};
