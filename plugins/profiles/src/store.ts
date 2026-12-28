import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { Sqlite } from "@usepico/sqlite";
import type { SessionId } from "@usepico/transcript/api";
import assignmentsTable from "./migrations/0001-assignments.ts";

interface Assignment {
  readonly session: SessionId;
  readonly profile: string;
  readonly inherited: number;
}

const store = (sql: SqlClient.SqlClient) => ({
  all: Effect.map(sql<Assignment>`SELECT session, profile, inherited FROM assignments`, (rows) => ({
    profiles: new Map(rows.map(({ session, profile }) => [session, profile])),
    inherited: new Set(rows.filter((row) => row.inherited === 1).map((row) => row.session)),
  })),
  assign: (session: SessionId, profile: string, inherited: boolean) =>
    sql`
      INSERT INTO assignments (session, profile, inherited)
      VALUES (${session}, ${profile}, ${inherited ? 1 : 0})
      ON CONFLICT (session) DO UPDATE SET profile = excluded.profile, inherited = excluded.inherited
    `,
  unassign: (session: SessionId) => sql`DELETE FROM assignments WHERE session = ${session}`,
});

export const openStore = (dir: string) =>
  Effect.map(Sqlite.open(`${dir}/profiles.db`, { "0001_assignments": assignmentsTable }), store);
