import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { JobId } from "@usepico/jobs/api";
import { Sqlite } from "@usepico/sqlite";
import type { Seq, SessionId } from "@usepico/transcript/api";
import sessionsTables from "./migrations/0001-sessions.ts";
import { makeWakeUps, type WakeUps } from "./wake-ups.ts";

export interface Child {
  readonly child: SessionId;
  readonly parent: SessionId;
  readonly root: SessionId;
  readonly reported: Seq;
}

export interface Open {
  readonly child: SessionId;
  readonly job: JobId;
  readonly prompt: string | null;
  readonly start: Seq;
}

const store = (sql: SqlClient.SqlClient, changed: WakeUps) => {
  const open = (child: SessionId) =>
    Effect.map(
      sql<Open>`SELECT child, job, prompt, start FROM open WHERE child = ${child}`,
      ([row]) => row,
    );
  return {
    children: sql<Child>`SELECT child, parent, root, reported FROM children`,
    pairs: sql<{
      readonly parent: SessionId;
      readonly child: SessionId;
    }>`SELECT parent, child FROM children ORDER BY child`,
    changed: changed.register,
    family: (session: SessionId) =>
      Effect.map(
        sql<{ readonly member: SessionId }>`
          WITH RECURSIVE family (member) AS (
            SELECT ${session}
            UNION SELECT child FROM children JOIN family ON parent = member
          )
          SELECT member FROM family ORDER BY member
        `,
        (rows) => rows.map(({ member }) => member),
      ),
    childrenOf: (parent: SessionId) =>
      Effect.map(
        sql<{ readonly child: SessionId }>`SELECT child FROM children WHERE parent = ${parent}`,
        (rows) => rows.map(({ child }) => child),
      ),
    child: (child: string) =>
      Effect.map(
        sql<Child>`SELECT child, parent, root, reported FROM children WHERE child = ${child}`,
        ([row]) => row,
      ),
    spawned: (child: Child, job: JobId, prompt: string, start: Seq) =>
      sql.withTransaction(
        Effect.andThen(
          sql`
            INSERT INTO children (child, parent, root, reported)
            VALUES (${child.child}, ${child.parent}, ${child.root}, ${child.reported})
          `,
          sql`INSERT INTO open (child, job, prompt, start) VALUES (${child.child}, ${job}, ${prompt}, ${start})`,
        ).pipe(Effect.andThen(sql.afterCommit(changed.wake))),
      ),
    open,
    ensureOpen: (child: SessionId, job: JobId, prompt: string | null, start: Seq) =>
      Effect.flatMap(
        sql<Open>`
          INSERT INTO open (child, job, prompt, start) VALUES (${child}, ${job}, ${prompt}, ${start})
          ON CONFLICT (child) DO UPDATE SET child = excluded.child
          RETURNING child, job, prompt, start
        `,
        ([row]) =>
          row === undefined
            ? Effect.die("the open row's upsert returned no row")
            : Effect.succeed(row),
      ),
    delivered: (job: JobId) => sql`UPDATE open SET prompt = NULL WHERE job = ${job}`,
    dropOpen: (job: JobId) => sql`DELETE FROM open WHERE job = ${job}`,
    byJob: (job: JobId) =>
      Effect.map(
        sql<Open>`SELECT child, job, prompt, start FROM open WHERE job = ${job}`,
        ([row]) => row,
      ),
    reported: (child: SessionId, settled: Seq) =>
      sql.withTransaction(
        Effect.andThen(
          sql`UPDATE children SET reported = ${settled} WHERE child = ${child}`,
          sql`DELETE FROM open WHERE child = ${child}`,
        ),
      ),
    forget: (child: SessionId) =>
      sql.withTransaction(
        Effect.andThen(
          sql`DELETE FROM open WHERE child = ${child}`,
          sql`DELETE FROM children WHERE child = ${child}`,
        ).pipe(Effect.andThen(sql.afterCommit(changed.wake))),
      ),
  };
};

export type Store = ReturnType<typeof store>;

export const openStore = (dir: string) =>
  Effect.gen(function* () {
    const sql = yield* Sqlite.open(`${dir}/sessions.db`, { "0001_sessions": sessionsTables });
    return store(sql, yield* makeWakeUps);
  });
