import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { Sqlite } from "@usepico/sqlite";
import type { SessionId } from "@usepico/transcript/api";
import assignmentsTable from "./migrations/0001-assignments.ts";

interface Assignment {
  readonly session: SessionId;
  readonly profile: string;
}

const store = (sql: SqlClient.SqlClient) => ({
  all: Effect.map(
    sql<Assignment>`SELECT session, profile FROM assignments`,
    (rows) => new Map(rows.map(({ session, profile }) => [session, profile])),
  ),
  assign: (session: SessionId, profile: string) =>
    sql`
      INSERT INTO assignments (session, profile) VALUES (${session}, ${profile})
      ON CONFLICT (session) DO UPDATE SET profile = excluded.profile
    `,
  unassign: (session: SessionId) => sql`DELETE FROM assignments WHERE session = ${session}`,
});

export const openStore = (dir: string) =>
  Effect.map(Sqlite.open(`${dir}/profiles.db`, { "0001_assignments": assignmentsTable }), store);
