import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { SessionId } from "./ids.ts";

export const sessions = (sql: SqlClient.SqlClient, changed: Effect.Effect<void>) => {
  const watching = new Map<SessionId, Set<{ replaced: boolean }>>();
  let newest = 0;
  const find = (id: SessionId) =>
    Effect.map(sql<{ readonly cwd: string }>`SELECT cwd FROM sessions WHERE id = ${id}`, ([row]) =>
      row === undefined ? null : { id, cwd: row.cwd },
    );
  return {
    create: (id: SessionId, cwd: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          newest = Math.max(yield* Clock.currentTimeMillis, newest + 1);
          const at = newest;
          const created = yield* sql`
            INSERT INTO sessions (id, cwd, created_at) VALUES (${id}, ${cwd}, ${at})
            ON CONFLICT (id) DO NOTHING
            RETURNING id
          `;
          if (created.length === 0) return { _tag: "Exists" } as const;
          for (const instance of watching.get(id) ?? []) instance.replaced = true;
          yield* sql.afterCommit(changed);
          return { _tag: "Created" } as const;
        }),
      ),
    follow: (id: SessionId) =>
      Effect.map(
        Effect.acquireRelease(
          Effect.sync(() => {
            const instance = { replaced: false };
            const set = watching.get(id) ?? new Set();
            watching.set(id, set.add(instance));
            return instance;
          }),
          (instance) =>
            Effect.sync(() => {
              const set = watching.get(id);
              set?.delete(instance);
              if (set?.size === 0) watching.delete(id);
            }),
        ),
        (instance) => ({
          bind: sql.withTransaction(
            Effect.map(find(id), (found) => {
              instance.replaced = false;
              return found !== null;
            }),
          ),
          read: <A, E, R>(read: Effect.Effect<A, E, R>) =>
            sql.withTransaction(
              Effect.all([
                read,
                Effect.map(find(id), (found) =>
                  instance.replaced ? "replaced" : found === null ? "deleted" : "same",
                ),
              ]),
            ),
        }),
      ),
    list: sql<{
      readonly id: SessionId;
      readonly cwd: string;
      readonly createdAt: number;
    }>`SELECT id, cwd, created_at AS createdAt FROM sessions ORDER BY id`,
    find,
    delete: (id: SessionId) =>
      Effect.gen(function* () {
        const deleted = yield* sql`DELETE FROM sessions WHERE id = ${id} RETURNING id`;
        if (deleted.length === 0) return { _tag: "NotFound" } as const;
        yield* sql.afterCommit(changed);
        // SQLite's own checkpoints are PASSIVE and keep the deleted text in old -wal frames.
        yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
        return { _tag: "Deleted" } as const;
      }),
  };
};

export type Sessions = ReturnType<typeof sessions>;
