import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { Sqlite } from "@usepico/sqlite";
import type { SessionId } from "@usepico/transcript/api";
import assignmentsTable from "./migrations/0001-assignments.ts";

const Limits = Schema.fromJsonString(Schema.Array(Schema.String));

interface Assignment {
  readonly session: SessionId;
  readonly own: string | null;
  readonly limits: string;
}

export interface Held {
  readonly own: string | undefined;
  readonly limits: ReadonlyArray<string>;
}

const store = (sql: SqlClient.SqlClient) => ({
  all: Effect.map(
    sql<Assignment>`SELECT session, own, limits FROM assignments`,
    (rows) =>
      new Map<SessionId, Held>(
        rows.map(({ session, own, limits }) => [
          session,
          { own: own ?? undefined, limits: Schema.decodeSync(Limits)(limits) },
        ]),
      ),
  ),
  assign: (session: SessionId, own: string) =>
    sql`
      INSERT INTO assignments (session, own, limits)
      VALUES (${session}, ${own}, '[]')
      ON CONFLICT (session) DO UPDATE SET own = excluded.own
    `,
  limit: (session: SessionId, limits: ReadonlyArray<string>) =>
    sql`
      INSERT INTO assignments (session, own, limits)
      VALUES (${session}, NULL, ${Schema.encodeSync(Limits)(limits)})
      ON CONFLICT (session) DO UPDATE SET limits = excluded.limits
    `,
  unassign: (session: SessionId) => sql`DELETE FROM assignments WHERE session = ${session}`,
});

export const openStore = (dir: string) =>
  Effect.map(Sqlite.open(`${dir}/profiles.db`, { "0001_assignments": assignmentsTable }), store);
