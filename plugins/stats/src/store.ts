import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { Sqlite } from "@usepico/sqlite";
import type { PluginName } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import type { Group, Kind } from "./api.ts";
import tables from "./migrations/0001-stats.ts";

export const slotMs = 15 * 60_000;

interface Filter {
  readonly from?: number | undefined;
  readonly to?: number | undefined;
  readonly groups: ReadonlySet<Group>;
  readonly session?: SessionId | undefined;
}

export interface Sum {
  readonly slot?: number;
  readonly session?: string | null;
  readonly cwd?: string | null;
  readonly source?: string;
  readonly purpose?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly effort?: string | null;
  readonly requests: number;
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cost: number | null;
}

export interface Pair {
  readonly source: PluginName;
  readonly kind: Kind | "session";
}

interface Parented {
  readonly id: SessionId;
  readonly cwd: string;
  readonly parent: SessionId | null;
}

interface Deleted {
  readonly id: SessionId;
  readonly deletedAt: number;
}

const columnsOf: Record<Group, ReadonlyArray<string>> = {
  day: [`at / ${slotMs} AS slot`],
  session: ["session"],
  cwd: ["cwd"],
  source: ["source"],
  purpose: ["purpose"],
  model: ["provider", "model", "effort"],
};

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const aliasOf = (column: string) => column.split(" AS ").at(-1) ?? column;

interface Inserted {
  readonly id: string;
}

const store = (sql: SqlClient.SqlClient) => {
  const insert = {
    input: (source: PluginName, json: string) => sql<Inserted>`
      INSERT OR IGNORE INTO inputs (source, id, session, at, sender, notice)
      SELECT ${source}, r.value ->> 'id', r.value ->> 'session', r.value ->> 'at', r.value ->> 'from',
        r.value ->> 'notice'
      FROM json_each(${json}) AS r
      RETURNING id`,
    run: (source: PluginName, json: string) => sql<Inserted>`
      INSERT OR IGNORE INTO runs (source, id, session, started_at, ended_at, end)
      SELECT ${source}, r.value ->> 'id', r.value ->> 'session', r.value ->> 'startedAt',
        r.value ->> 'endedAt', r.value ->> 'end'
      FROM json_each(${json}) AS r
      RETURNING id`,
    request: (source: PluginName, json: string) => sql<Inserted>`
      INSERT OR IGNORE INTO requests
        (source, id, session, started_at, at, purpose, provider, model, effort, input, output,
         cache_read, cache_write, cost, error)
      SELECT ${source}, r.value ->> 'id', r.value ->> 'session', r.value ->> 'startedAt', r.value ->> 'at',
        r.value ->> 'purpose', r.value ->> '$.model.provider', r.value ->> '$.model.model',
        r.value ->> '$.model.effort', r.value ->> '$.usage.input', r.value ->> '$.usage.output',
        r.value ->> '$.usage.cacheRead', r.value ->> '$.usage.cacheWrite', r.value ->> '$.usage.cost',
        r.value ->> 'error'
      FROM json_each(${json}) AS r
      RETURNING id`,
    tool: (source: PluginName, json: string) => sql<Inserted>`
      INSERT OR IGNORE INTO tools (source, id, session, started_at, at, action, failed)
      SELECT ${source}, r.value ->> 'id', r.value ->> 'session', r.value ->> 'startedAt', r.value ->> 'at',
        r.value ->> 'action', r.value ->> 'failed'
      FROM json_each(${json}) AS r
      RETURNING id`,
  };
  return {
    known: (pairs: ReadonlyArray<Pair>) =>
      sql`
        INSERT OR IGNORE INTO sources (source, kind)
        SELECT r.value ->> 'source', r.value ->> 'kind' FROM json_each(${toJson(pairs)}) AS r`,
    position: (source: PluginName, kind: Kind) =>
      Effect.map(
        sql<{ readonly position: string | null }>`
          SELECT position FROM sources WHERE source = ${source} AND kind = ${kind}`,
        ([row]) => row?.position ?? null,
      ),
    add: (source: PluginName, kind: Kind, records: ReadonlyArray<Inserted>) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const inserted = yield* insert[kind](source, toJson(records));
          const last = records.at(-1);
          if (inserted.length > 0 && last !== undefined)
            yield* sql`
              UPDATE sources SET position = ${last.id} WHERE source = ${source} AND kind = ${kind}`;
          return inserted.length;
        }),
      ),
    sessions: (rows: ReadonlyArray<Parented>, parentKnown: boolean) =>
      sql`
        INSERT INTO sessions (id, cwd, parent, parent_known)
        SELECT r.value ->> 'id', r.value ->> 'cwd', r.value ->> 'parent', ${parentKnown ? 1 : 0}
        FROM json_each(${toJson(rows)}) AS r WHERE true
        ON CONFLICT (id) DO UPDATE SET
          parent = coalesce(sessions.parent, excluded.parent),
          parent_known = sessions.parent_known OR excluded.parent_known`,
    deletions: (
      deleted: ReadonlyArray<Deleted>,
      witnesses: ReadonlyMap<SessionId, ReadonlyArray<Pair>>,
    ) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const added = yield* sql<{ readonly session: SessionId }>`
            INSERT OR IGNORE INTO deletions (session, deleted_at)
            SELECT r.value ->> 'id', r.value ->> 'deletedAt' FROM json_each(${toJson(deleted)}) AS r
            RETURNING session`;
          const rows = added.flatMap(({ session }) =>
            (witnesses.get(session) ?? []).map((pair) => ({ session, ...pair })),
          );
          if (rows.length > 0)
            yield* sql`
              INSERT OR IGNORE INTO witnessed (session, source, kind)
              SELECT r.value ->> 'session', r.value ->> 'source', r.value ->> 'kind'
              FROM json_each(${toJson(rows)}) AS r`;
        }),
      ),
    sums: ({ from, to, groups, session }: Filter) => {
      const columns = [...groups].flatMap((group) => columnsOf[group]);
      const keys = sql.literal(columns.map(aliasOf).join(", "));
      const within = sql.and([
        sql`input IS NOT NULL`,
        ...(session === undefined ? [] : [sql`requests.session = ${session}`]),
        ...(from === undefined ? [] : [sql`at >= ${from}`]),
        ...(to === undefined ? [] : [sql`at < ${to}`]),
      ]);
      return sql<Sum>`
      SELECT ${sql.literal(columns.map((column) => `${column}, `).join(""))}
        count(*) AS requests, sum(input) AS input, sum(output) AS output,
        sum(cache_read) AS cacheRead, sum(cache_write) AS cacheWrite,
        CASE WHEN count(cost) = count(*) THEN sum(cost) END AS cost
      FROM requests LEFT JOIN sessions ON sessions.id = requests.session
      WHERE ${within}
      ${columns.length === 0 ? sql.literal("") : sql`GROUP BY ${keys}`}
      HAVING count(*) > 0
    `;
    },
  };
};

export const openStore = (dir: string) =>
  Effect.map(Sqlite.open(`${dir}/stats.db`, { "0001_stats": tables }), store);

export type Store = ReturnType<typeof store>;
