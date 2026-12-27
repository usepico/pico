import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { Sqlite } from "@usepico/sqlite";
import type { PluginName } from "@usepico/kernel-api";
import { type Group, type UsageRecord, UsageRecords } from "./api.ts";
import tables from "./migrations/0001-usage.ts";

export const slotMs = 15 * 60_000;

export interface Filter {
  readonly from?: number | undefined;
  readonly to?: number | undefined;
  readonly groups: ReadonlySet<Group>;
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
}

const columnsOf: Record<Group, ReadonlyArray<string>> = {
  day: [`at / ${slotMs} AS slot`],
  session: ["session"],
  cwd: ["cwd"],
  source: ["source"],
  purpose: ["purpose"],
  model: ["provider", "model", "effort"],
};

const encodeRecords = Schema.encodeSync(Schema.fromJsonString(UsageRecords));

const aliasOf = (column: string) => column.split(" AS ").at(-1) ?? column;

const store = (sql: SqlClient.SqlClient) => ({
  position: (source: PluginName) =>
    Effect.map(
      sql<{ readonly id: string }>`SELECT id FROM positions WHERE source = ${source}`,
      ([row]) => row?.id ?? null,
    ),
  add: (source: PluginName, records: ReadonlyArray<UsageRecord>) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const inserted = yield* sql`
          INSERT OR IGNORE INTO requests
            (source, id, at, session, cwd, purpose, provider, model, effort, input, output, cache_read, cache_write)
          SELECT ${source}, r.value ->> 'id', r.value ->> 'at', r.value ->> 'session', r.value ->> 'cwd',
            r.value ->> 'purpose', r.value ->> '$.model.provider', r.value ->> '$.model.model',
            r.value ->> '$.model.effort', r.value ->> '$.usage.input', r.value ->> '$.usage.output',
            r.value ->> '$.usage.cacheRead', r.value ->> '$.usage.cacheWrite'
          FROM json_each(${encodeRecords(records)}) AS r
          RETURNING id
        `;
        const last = records.at(-1);
        if (inserted.length > 0 && last !== undefined)
          yield* sql`
            INSERT INTO positions (source, id) VALUES (${source}, ${last.id})
            ON CONFLICT (source) DO UPDATE SET id = excluded.id
          `;
        return inserted.length;
      }),
    ),
  sums: ({ from, to, groups }: Filter) => {
    const columns = [...groups].flatMap((group) => columnsOf[group]);
    const keys = sql.literal(columns.map(aliasOf).join(", "));
    const within = sql.and([
      sql`1`,
      ...(from === undefined ? [] : [sql`at >= ${from}`]),
      ...(to === undefined ? [] : [sql`at < ${to}`]),
    ]);
    return sql<Sum>`
      SELECT ${sql.literal(columns.map((column) => `${column}, `).join(""))}
        count(*) AS requests, sum(input) AS input, sum(output) AS output,
        sum(cache_read) AS cacheRead, sum(cache_write) AS cacheWrite
      FROM requests WHERE ${within}
      ${columns.length === 0 ? sql.literal("") : sql`GROUP BY ${keys}`}
      HAVING count(*) > 0
    `;
  },
});

export const openStore = (dir: string) =>
  Effect.map(Sqlite.open(`${dir}/usage.db`, { "0001_usage": tables }), store);

export type Store = ReturnType<typeof store>;
