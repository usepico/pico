import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { SessionId } from "./ids.ts";

export const sessions = (sql: SqlClient.SqlClient, changed: Effect.Effect<void>) => ({
  create: (id: SessionId, cwd: string) =>
    Effect.gen(function* () {
      const at = yield* Clock.currentTimeMillis;
      const created = yield* sql`
        INSERT INTO sessions (id, cwd, created_at) VALUES (${id}, ${cwd}, ${at})
        ON CONFLICT (id) DO NOTHING
        RETURNING id
      `;
      if (created.length === 0) return { _tag: "Exists" } as const;
      yield* sql.afterCommit(changed);
      return { _tag: "Created" } as const;
    }),
  list: sql<{
    readonly id: SessionId;
    readonly cwd: string;
  }>`SELECT id, cwd FROM sessions ORDER BY id`,
  find: (id: SessionId) =>
    Effect.map(sql<{ readonly cwd: string }>`SELECT cwd FROM sessions WHERE id = ${id}`, ([row]) =>
      row === undefined ? null : { id, cwd: row.cwd },
    ),
  delete: (id: SessionId) =>
    Effect.gen(function* () {
      const deleted = yield* sql`DELETE FROM sessions WHERE id = ${id} RETURNING id`;
      if (deleted.length === 0) return { _tag: "NotFound" } as const;
      // SQLite's own checkpoints are PASSIVE and keep the deleted text in old -wal frames.
      yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
      yield* sql.afterCommit(changed);
      return { _tag: "Deleted" } as const;
    }),
});

export type Sessions = ReturnType<typeof sessions>;
