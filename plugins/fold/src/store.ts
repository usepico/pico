import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { indexedText } from "@usepico/fts/words";
import { Sqlite } from "@usepico/sqlite";
import type { Seq, SessionId } from "@usepico/transcript/api";
import type { Version as VersionId } from "./api.ts";
import type { Version, Written } from "./notice.ts";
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
  | (Common & {
      readonly invalidated: 0;
      readonly at: number;
      readonly summary: string;
      readonly has_body: 0 | 1;
    })
  | (Common & { readonly invalidated: 1; readonly summary: null; readonly has_body: 0 });

const versionOf = (row: Listed): Version => {
  const { id, key, anchor } = row;
  if (row.invalidated === 1) return { _tag: "Invalidated", id, key, anchor };
  return {
    _tag: "Written",
    id,
    key,
    anchor,
    at: row.at,
    summary: row.summary,
    body: row.has_body === 1,
  };
};

type Row = { readonly session: SessionId } & (
  | (Common & { readonly invalidated: 0; readonly summary: string; readonly body: string | null })
  | (Common & { readonly invalidated: 1; readonly summary: null; readonly body: null })
);

export interface Found {
  readonly id: VersionId;
  readonly session: SessionId;
  readonly key: string;
  readonly at: number;
  readonly summary: string;
  readonly has_body: 0 | 1;
}

const store = (sql: SqlClient.SqlClient) => {
  const remove = (where: Statement.Fragment, views?: Statement.Fragment) =>
    Effect.orDie(
      sql.withTransaction(
        Effect.all([
          sql`DELETE FROM ledger_words WHERE rowid IN (SELECT id FROM ledger_versions WHERE ${where})`,
          sql`DELETE FROM ledger_versions WHERE ${where}`,
          ...(views === undefined ? [] : [sql`DELETE FROM ledger_views WHERE ${views}`]),
        ]),
      ),
    );
  const insert = (session: SessionId, anchor: Seq, at: number, version: NewVersion) =>
    Effect.flatMap(
      version._tag === "Written"
        ? sql<{ readonly id: VersionId }>`
            INSERT INTO ledger_versions (session, key, anchor, at, summary, body, invalidated)
            VALUES (${session}, ${version.key}, ${anchor}, ${at}, ${version.summary},
                    ${version.body ?? null}, 0)
            RETURNING id
          `
        : sql<{ readonly id: VersionId }>`
            INSERT INTO ledger_versions (session, key, anchor, at, summary, body, invalidated)
            VALUES (${session}, ${version.key}, ${anchor}, ${at}, NULL, NULL, 1)
            RETURNING id
          `,
      ([row]) =>
        row === undefined ? Effect.die("the insert returned no id") : Effect.succeed(row.id),
    );
  return {
    add: (session: SessionId, anchor: Seq, at: number, version: NewVersion) =>
      Effect.orDie(
        sql.withTransaction(
          Effect.gen(function* () {
            const id = yield* insert(session, anchor, at, version);
            if (version._tag === "Written")
              yield* sql`
                INSERT INTO ledger_words (rowid, key, summary, body)
                VALUES (${id}, ${indexedText(version.key)}, ${indexedText(version.summary)},
                        ${version.body === undefined ? null : indexedText(version.body)})
              `;
            return id;
          }),
        ),
      ),
    of: (session: SessionId) =>
      Effect.orDie(
        Effect.map(
          sql<Listed>`
            SELECT id, key, anchor, at, summary, body IS NOT NULL AS has_body, invalidated FROM ledger_versions
            WHERE session = ${session} ORDER BY id
          `,
          (rows) => rows.map(versionOf),
        ),
      ),
    at: (id: VersionId) =>
      Effect.orDie(
        Effect.map(
          sql<Row>`
            SELECT id, session, key, anchor, summary, body, invalidated FROM ledger_versions
            WHERE id = ${id}
          `,
          ([row]) => row,
        ),
      ),
    show: (session: SessionId, last: Seq, shown: ReadonlyArray<Written>) => {
      const ids = JSON.stringify(shown.map(({ id }) => id));
      return Effect.orDie(
        sql.withTransaction(
          Effect.gen(function* () {
            const newer = yield* sql`
              INSERT INTO ledger_views (session, last) VALUES (${session}, ${last})
              ON CONFLICT (session) DO UPDATE SET last = excluded.last
              WHERE excluded.last >= ledger_views.last
              RETURNING last
            `;
            if (newer.length === 0) return;
            yield* sql`DELETE FROM ledger_shown WHERE version IN (SELECT id FROM ledger_versions WHERE session = ${session})`;
            yield* sql`
              INSERT INTO ledger_shown (version)
              SELECT id FROM ledger_versions
              WHERE id IN (SELECT value FROM json_each(${ids}))
            `;
          }),
        ),
      );
    },
    drop: (session: SessionId) => remove(sql`session = ${session}`, sql`session = ${session}`),
    newest: (session?: SessionId) =>
      Effect.orDie(
        Effect.map(
          sql<{ readonly id: VersionId | null }>`
            SELECT max(id) AS id FROM ledger_versions
            ${session === undefined ? sql.literal("") : sql`WHERE session = ${session}`}
          `,
          ([row]) => row?.id ?? undefined,
        ),
      ),
    dropOthers: (live: ReadonlyArray<SessionId>, through: VersionId | undefined) =>
      remove(
        sql`id <= ${through ?? 0} AND session NOT IN ${sql.in(live)}`,
        sql`session NOT IN ${sql.in(live)}`,
      ),
    dropBefore: (session: SessionId, through: VersionId, before: Seq | undefined) =>
      remove(
        sql`session = ${session} AND id <= ${through} AND ${before === undefined ? sql.literal("1") : sql`anchor < ${before}`}`,
      ),
    matched: (match: string) =>
      Effect.orDie(
        Effect.map(
          sql<{ readonly session: SessionId }>`
            SELECT DISTINCT v.session
            FROM ledger_words
            JOIN ledger_shown s ON s.version = ledger_words.rowid
            JOIN ledger_versions v ON v.id = s.version
            WHERE ledger_words MATCH ${match}
          `,
          (rows) => rows.map(({ session }) => session),
        ),
      ),
    search: (match: string, { limit, offset }: { limit: number; offset: number }) =>
      Effect.orDie(
        sql.withTransaction(
          Effect.all({
            rows: sql<Found>`
              SELECT v.id, v.session, v.key, v.at, v.summary, v.body IS NOT NULL AS has_body
              FROM ledger_words
              JOIN ledger_shown s ON s.version = ledger_words.rowid
              JOIN ledger_versions v ON v.id = s.version
              WHERE ledger_words MATCH ${match}
              ORDER BY bm25(ledger_words), v.id DESC
              LIMIT ${limit} OFFSET ${offset}
            `,
            total: Effect.map(
              sql<{ readonly total: number }>`
                SELECT count(*) AS total
                FROM ledger_words JOIN ledger_shown s ON s.version = ledger_words.rowid
                WHERE ledger_words MATCH ${match}
              `,
              ([row]) => row?.total ?? 0,
            ),
          }),
        ),
      ),
  };
};

export type Store = ReturnType<typeof store>;

export const openStore = (dir: string) =>
  Effect.map(Sqlite.open(`${dir}/ledger.db`, { "0001_versions": versions }), store);
