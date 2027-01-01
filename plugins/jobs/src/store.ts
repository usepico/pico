import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Stream from "effect/Stream";
import type * as SqlClient from "effect/sql/SqlClient";
import type { PluginName } from "@usepico/kernel-api";
import { Sqlite } from "@usepico/sqlite";
import type { SessionId } from "@usepico/transcript/api";
import type { EndState, Job, JobId } from "./api.ts";
import jobsTable from "./migrations/0001-jobs.ts";

export interface Ended {
  readonly job: Job;
  readonly report: string;
}

interface Row extends Job {
  readonly report: string | null;
}

const columns = "id, session, owner, title, cancel, state, started, start, ended";

const endedOf = ({ report, ...job }: Row): Ended => ({ job, report: report ?? "" });

const running = (sql: SqlClient.SqlClient, session: SessionId) =>
  sql<Job>`
    SELECT ${sql.literal(columns)} FROM jobs
    WHERE session = ${session} AND state = 'running'
    ORDER BY started DESC, id DESC
  `;

const ended = (sql: SqlClient.SqlClient, session: SessionId, limit: number) =>
  sql<Job>`
    SELECT ${sql.literal(columns)} FROM jobs
    WHERE session = ${session} AND state <> 'running'
    ORDER BY ended DESC, id DESC
    LIMIT ${limit}
  `;

const endedCount = (sql: SqlClient.SqlClient, session: SessionId) =>
  Effect.map(
    sql<{ readonly count: number }>`
      SELECT count(*) AS count FROM jobs WHERE session = ${session} AND state <> 'running'
    `,
    ([row]) => row?.count ?? 0,
  );

const pending = (sql: SqlClient.SqlClient, session: SessionId) =>
  sql<Job>`
    SELECT ${sql.literal(columns)} FROM jobs
    WHERE session = ${session} AND (state = 'running' OR delivered = 0)
    ORDER BY started, id
  `;

const watchedTable = ({ mutation, query }: Reactivity.Reactivity) => ({
  writing: <A, E, R>(write: Effect.Effect<A, E, R>) =>
    Effect.uninterruptible(mutation(["jobs"], write)),
  watching: <A, E, R>(read: Effect.Effect<A, E, R>) =>
    Effect.map(query(["jobs"], read), (reads) =>
      Stream.fromQueue(reads).pipe(
        Stream.buffer({ capacity: 1, strategy: "sliding" }),
        Stream.changes,
      ),
    ),
});

const store = (
  sql: SqlClient.SqlClient,
  { writing, watching }: ReturnType<typeof watchedTable>,
) => ({
  insert: (job: Job) =>
    Effect.map(
      writing(sql`
        INSERT INTO jobs (id, session, owner, title, cancel, state, started, start)
        VALUES (${job.id}, ${job.session}, ${job.owner}, ${job.title}, ${job.cancel}, 'running', ${job.started}, ${job.start})
        ON CONFLICT (id) DO NOTHING
        RETURNING id
      `),
      (rows) => rows.length > 0,
    ),
  find: (id: string) =>
    Effect.map(sql<Job>`SELECT ${sql.literal(columns)} FROM jobs WHERE id = ${id}`, ([job]) => job),
  end: (
    id: JobId,
    end: { readonly state: EndState; readonly report: string; readonly at: number },
    owner?: PluginName,
  ) =>
    Effect.map(
      writing(sql<Row>`
        UPDATE jobs SET state = ${end.state}, report = ${end.report}, ended = ${end.at}
        WHERE id = ${id} AND state = 'running'
        ${owner === undefined ? sql.literal("") : sql`AND owner = ${owner}`}
        RETURNING ${sql.literal(columns)}, report
      `),
      ([row]) => (row === undefined ? undefined : endedOf(row)),
    ),
  removeSession: (session: SessionId) => writing(sql`DELETE FROM jobs WHERE session = ${session}`),
  delivered: (id: JobId) => writing(sql`UPDATE jobs SET delivered = 1 WHERE id = ${id}`),
  pending: (session: SessionId) => watching(pending(sql, session)),
  undelivered: Effect.map(
    sql<Row>`
      SELECT ${sql.literal(columns)}, report FROM jobs
      WHERE state <> 'running' AND delivered = 0
      ORDER BY ended, id
    `,
    (rows) => rows.map(endedOf),
  ),
  running: (session: SessionId) => running(sql, session),
  list: (session: SessionId, limit: number) =>
    sql.withTransaction(
      Effect.all({
        running: running(sql, session),
        ended: ended(sql, session, limit),
        endedCount: endedCount(sql, session),
      }),
    ),
});

export const openStore = (dir: string) =>
  Effect.gen(function* () {
    const sql = yield* Sqlite.open(`${dir}/jobs.db`, { "0001_jobs": jobsTable });
    return store(sql, watchedTable(yield* Reactivity.make));
  });
