import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { Sqlite } from "@usepico/sqlite";
import type { Seq, SessionId } from "@usepico/transcript/api";
import type { Version as VersionId } from "./api.ts";
import type { Version } from "./notice.ts";
import versions from "./migrations/0001-versions.ts";

export type NewVersion =
  | {
      readonly _tag: "Written";
      readonly key: string;
      readonly summary: string;
      readonly body?: string;
    }
  | { readonly _tag: "Invalidated"; readonly key: string };

interface Common {
  readonly id: VersionId;
  readonly key: string;
  readonly anchor: Seq;
}

type Listed =
  | (Common & { readonly invalidated: 0; readonly summary: string; readonly has_body: 0 | 1 })
  | (Common & { readonly invalidated: 1; readonly summary: null; readonly has_body: 0 });

const versionOf = (row: Listed): Version => {
  const { id, key, anchor } = row;
  if (row.invalidated === 1) return { _tag: "Invalidated", id, key, anchor };
  return { _tag: "Written", id, key, anchor, summary: row.summary, body: row.has_body === 1 };
};

type Row =
  | (Common & { readonly invalidated: 0; readonly summary: string; readonly body: string | null })
  | (Common & { readonly invalidated: 1; readonly summary: null; readonly body: null });

const store = (sql: SqlClient.SqlClient) => ({
  add: (session: SessionId, anchor: Seq, version: NewVersion) =>
    Effect.orDie(
      Effect.flatMap(
        version._tag === "Written"
          ? sql<{ readonly id: VersionId }>`
              INSERT INTO ledger_versions (session, key, anchor, summary, body, invalidated)
              VALUES (${session}, ${version.key}, ${anchor}, ${version.summary},
                      ${version.body ?? null}, 0)
              RETURNING id
            `
          : sql<{ readonly id: VersionId }>`
              INSERT INTO ledger_versions (session, key, anchor, summary, body, invalidated)
              VALUES (${session}, ${version.key}, ${anchor}, NULL, NULL, 1)
              RETURNING id
            `,
        ([row]) =>
          row === undefined ? Effect.die("the insert returned no id") : Effect.succeed(row.id),
      ),
    ),
  of: (session: SessionId) =>
    Effect.orDie(
      Effect.map(
        sql<Listed>`
          SELECT id, key, anchor, summary, body IS NOT NULL AS has_body, invalidated FROM ledger_versions
          WHERE session = ${session} ORDER BY id
        `,
        (rows) => rows.map(versionOf),
      ),
    ),
  at: (session: SessionId, id: VersionId) =>
    Effect.orDie(
      Effect.map(
        sql<Row>`
          SELECT id, key, anchor, summary, body, invalidated FROM ledger_versions
          WHERE session = ${session} AND id = ${id}
        `,
        ([row]) => row,
      ),
    ),
  drop: (session: SessionId) =>
    Effect.orDie(Effect.asVoid(sql`DELETE FROM ledger_versions WHERE session = ${session}`)),
  newest: Effect.orDie(
    Effect.map(
      sql<{ readonly id: VersionId | null }>`SELECT max(id) AS id FROM ledger_versions`,
      ([row]) => row?.id ?? undefined,
    ),
  ),
  dropOthers: (live: ReadonlyArray<SessionId>, through: VersionId) =>
    Effect.orDie(
      Effect.asVoid(
        sql`DELETE FROM ledger_versions WHERE id <= ${through} AND session NOT IN ${sql.in(live)}`,
      ),
    ),
});

export type Store = ReturnType<typeof store>;

export const openStore = (dir: string) =>
  Effect.map(Sqlite.open(`${dir}/ledger.db`, { "0001_versions": versions }), store);
