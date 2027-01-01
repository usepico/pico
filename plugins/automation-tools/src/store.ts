import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { JobId } from "@usepico/jobs/api";
import { Sqlite } from "@usepico/sqlite";
import type { SessionId } from "@usepico/transcript/api";
import startsTable from "./migrations/0001-starts.ts";

// An execution a session started, from before it starts until its job has ended. The execution and
// the job both have its id.
export interface Start {
  readonly id: JobId;
  readonly session: SessionId;
  readonly automation: string;
  readonly payload: Schema.Json;
}

const store = (sql: SqlClient.SqlClient) => ({
  insert: ({ id, session, automation, payload }: Start) =>
    Effect.orDie(sql`
      INSERT INTO starts (id, session, automation, payload)
      VALUES (${id}, ${session}, ${automation}, ${JSON.stringify(payload)})
    `),
  all: Effect.orDie(
    Effect.map(
      sql<Omit<Start, "payload"> & { readonly payload: string }>`
        SELECT id, session, automation, payload FROM starts ORDER BY id
      `,
      (rows) => rows.map((row): Start => ({ ...row, payload: JSON.parse(row.payload) })),
    ),
  ),
  // Answers false when there is no such start.
  stop: (id: JobId) =>
    Effect.map(
      sql`UPDATE starts SET stopped = 1 WHERE id = ${id} RETURNING id`,
      (rows) => rows.length > 0,
    ),
  // Marks every start of a session stopped and answers their ids.
  stopSession: (session: SessionId) =>
    Effect.map(
      Effect.orDie(
        sql<{
          readonly id: JobId;
        }>`UPDATE starts SET stopped = 1 WHERE session = ${session} RETURNING id`,
      ),
      (rows) => rows.map(({ id }) => id),
    ),
  isStopped: (id: JobId) =>
    Effect.map(
      sql`SELECT 1 FROM starts WHERE id = ${id} AND stopped = 1`,
      (rows) => rows.length > 0,
    ),
  remove: (id: JobId) => Effect.asVoid(sql`DELETE FROM starts WHERE id = ${id}`),
});

export type Store = ReturnType<typeof store>;

export const openStore = (dir: string) =>
  Effect.map(Sqlite.open(`${dir}/automation-tools.db`, { "0001_starts": startsTable }), store);
