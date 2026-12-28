import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { SessionId } from "./ids.ts";

export const sessions = (sql: SqlClient.SqlClient, changed: Effect.Effect<void>) => {
  const find = (id: SessionId) =>
    Effect.map(sql<{ readonly cwd: string }>`SELECT cwd FROM sessions WHERE id = ${id}`, ([row]) =>
      row === undefined ? null : { id, cwd: row.cwd },
    );
  const wasDeleted = (id: SessionId) =>
    Effect.map(sql`SELECT 1 FROM deleted_sessions WHERE id = ${id}`, (rows) => rows.length > 0);
  return {
    wasDeleted,
    create: (id: SessionId, cwd: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (yield* wasDeleted(id)) return { _tag: "Deleted" } as const;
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
      ),
    readWithGone: <A, E, R>(id: SessionId, read: Effect.Effect<A, E, R>) =>
      sql.withTransaction(Effect.all([read, Effect.map(find(id), (found) => found === null)])),
    deleted: sql<{
      readonly id: SessionId;
      readonly deletedAt: number;
    }>`SELECT id, deleted_at AS deletedAt FROM deleted_sessions ORDER BY id`,
    list: sql<{
      readonly id: SessionId;
      readonly cwd: string;
    }>`SELECT id, cwd FROM sessions ORDER BY id`,
    find,
    delete: (id: SessionId) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const deleted = yield* sql.withTransaction(
          Effect.gen(function* () {
            const gone = yield* sql`DELETE FROM sessions WHERE id = ${id} RETURNING id`;
            if (gone.length > 0)
              yield* sql`INSERT INTO deleted_sessions (id, deleted_at) VALUES (${id}, ${now})`;
            return gone;
          }),
        );
        if (deleted.length === 0) return { _tag: "NotFound" } as const;
        yield* sql.afterCommit(changed);
        // SQLite's own checkpoints are PASSIVE and keep the deleted text in old -wal frames.
        yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
        return { _tag: "Deleted" } as const;
      }),
  };
};

export type Sessions = ReturnType<typeof sessions>;
