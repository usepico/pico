import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { Sqlite } from "@usepico/sqlite";
import type { SessionId } from "@usepico/transcript/api";
import { type Workspace, WorkspaceId } from "./api.ts";
import workspacesTables from "./migrations/0001-workspaces.ts";
import { makeWakeUps, type WakeUps, watched } from "./wake-ups.ts";

const ProjectsJson = Schema.fromJsonString(Schema.Array(Schema.String));

const Row = Schema.Struct({
  id: WorkspaceId,
  name: Schema.String,
  projects: ProjectsJson,
  archived: Schema.BooleanFromBit,
});

const rowsOf = Schema.decodeUnknownEffect(Schema.Array(Row));
const rowOf = Schema.encodeSync(Row);
const projectsJson = Schema.encodeSync(ProjectsJson);
const bit = (archived: boolean) => (archived ? 1 : 0);

const columns = "id, name, projects, archived";

export interface Change {
  readonly name?: string;
  readonly projects?: ReadonlyArray<string>;
  readonly archived?: boolean;
}

const store = (sql: SqlClient.SqlClient, changed: WakeUps) => {
  const workspaces = (rows: Effect.Effect<ReadonlyArray<unknown>, unknown>) =>
    Effect.orDie(Effect.flatMap(rows, rowsOf));
  const find = (id: WorkspaceId) =>
    Effect.map(
      workspaces(sql`SELECT ${sql.literal(columns)} FROM workspaces WHERE id = ${id}`),
      ([workspace]) => workspace,
    );
  return {
    insert: (workspace: Workspace) => {
      const row = rowOf(workspace);
      return Effect.orDie(sql`
        INSERT INTO workspaces (id, name, projects, archived)
        VALUES (${row.id}, ${row.name}, ${row.projects}, ${row.archived})
      `).pipe(Effect.andThen(sql.afterCommit(changed.wake)));
    },
    list: (archived: boolean) =>
      workspaces(sql`
        SELECT ${sql.literal(columns)} FROM workspaces
        WHERE archived = ${bit(archived)}
        ORDER BY rowid
      `),
    find,
    patch: (id: string, change: Change) =>
      Effect.map(
        Effect.orDie(sql`
          UPDATE workspaces SET
            name = coalesce(${change.name ?? null}, name),
            projects = coalesce(${change.projects === undefined ? null : projectsJson(change.projects)}, projects),
            archived = coalesce(${change.archived === undefined ? null : bit(change.archived)}, archived)
          WHERE id = ${id}
          RETURNING id
        `).pipe(Effect.tap(sql.afterCommit(changed.wake))),
        (rows) => rows.length > 0,
      ),
    join: (session: SessionId, workspace: WorkspaceId, enter: Effect.Effect<void>) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            yield* sql`
              INSERT INTO sessions (session, workspace)
              SELECT ${session}, id FROM workspaces WHERE id = ${workspace} AND archived = 0
              ON CONFLICT (session) DO NOTHING
            `;
            const [recorded] = yield* sql<{ readonly workspace: WorkspaceId }>`
              SELECT workspace FROM sessions WHERE session = ${session}
            `;
            yield* sql.afterCommit(changed.wake);
            if (recorded?.workspace === workspace) yield* enter;
            return recorded?.workspace;
          }),
        )
        .pipe(Effect.orDie),
    leave: (session: SessionId) =>
      Effect.orDie(sql`DELETE FROM sessions WHERE session = ${session}`).pipe(
        Effect.andThen(sql.afterCommit(changed.wake)),
      ),
    sessionsIn: (workspace: WorkspaceId) =>
      Effect.map(
        Effect.orDie(sql<{ readonly session: SessionId }>`
          SELECT session FROM sessions WHERE workspace = ${workspace} ORDER BY rowid
        `),
        (rows) => rows.map(({ session }) => session),
      ),
    watched: <A>(read: Effect.Effect<A>) => watched(changed, read),
    of: (session: SessionId) =>
      Effect.map(
        workspaces(sql`
          SELECT w.id, w.name, w.projects, w.archived
          FROM sessions s JOIN workspaces w ON w.id = s.workspace
          WHERE s.session = ${session}
        `),
        ([workspace]) => workspace,
      ),
  };
};

export type Store = ReturnType<typeof store>;

export const openStore = (dir: string) =>
  Effect.gen(function* () {
    const sql = yield* Sqlite.open(`${dir}/workspaces.db`, { "0001_workspaces": workspacesTables });
    return store(sql, yield* makeWakeUps);
  });
