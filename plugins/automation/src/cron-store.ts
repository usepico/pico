import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { keys, type Wake } from "./feed/wake.ts";
import type { Atomically } from "./store.ts";

export interface Counting {
  readonly automation: string;
  readonly from: number;
  readonly key: string;
}

const noCrons = "[]";

export const cronStore = (sql: SqlClient.SqlClient, atomically: Atomically, wake: Wake) => {
  const claim = ({ automation, from, key }: Counting, due: number) => sql`
    UPDATE crons SET due = ${due}
    WHERE automation = ${automation} AND due = ${from} AND expressions = ${key}
    RETURNING 1
  `;
  return {
    claim,
    skipDue: (counting: Counting, due: number) => Effect.orDie(claim(counting, due)),
    countFor: (
      automation: string,
      answered: string,
      defaultOn: boolean,
      first: number,
      now: number,
    ) =>
      atomically(
        Effect.gen(function* () {
          const [row] = yield* sql<{
            readonly due: number;
            readonly expressions: string | null;
            readonly chosen: number | null;
          }>`SELECT due, expressions, chosen FROM crons WHERE automation = ${automation}`;
          const on = row?.chosen == null ? defaultOn : row.chosen === 1;
          const counted = on ? answered : noCrons;
          const from = (due: number) => (counted === noCrons ? null : due);
          if (row === undefined) {
            yield* sql`INSERT INTO crons (automation, due, expressions) VALUES (${automation}, ${first}, ${counted})`;
            return from(first);
          }
          if (row.expressions === counted) return from(row.due);
          if (row.expressions === null) {
            yield* sql`UPDATE crons SET expressions = ${counted} WHERE automation = ${automation}`;
            return from(row.due);
          }
          yield* sql`
            UPDATE crons SET due = ${now}, expressions = ${counted} WHERE automation = ${automation}
          `;
          return null;
        }),
      ),
    setCrons: (automation: string, on: boolean, defaultOn: boolean, now: number) =>
      atomically(
        Effect.gen(function* () {
          const [row] = yield* sql<{ readonly chosen: number | null }>`
            SELECT chosen FROM crons WHERE automation = ${automation}
          `;
          const was = row?.chosen == null ? defaultOn : row.chosen === 1;
          yield* sql`
            INSERT INTO crons (automation, due, expressions, chosen)
            VALUES (${automation}, ${now}, NULL, ${Number(on)})
            ON CONFLICT (automation) DO UPDATE SET chosen = excluded.chosen
          `;
          if (was && !on)
            yield* sql`UPDATE crons SET expressions = ${noCrons} WHERE automation = ${automation}`;
          if (!was && on)
            yield* sql`
              UPDATE crons SET due = ${now}, expressions = NULL WHERE automation = ${automation}
            `;
        }),
      ).pipe(Effect.tap(() => wake([keys.due]))),
    settle: (
      automations: ReadonlyArray<{
        readonly automation: string;
        readonly scheduled: boolean;
        readonly cronsOn: boolean;
      }>,
    ) =>
      atomically(
        Effect.forEach(
          automations,
          ({ automation, scheduled, cronsOn }) => sql`
            UPDATE crons SET expressions = ${noCrons}
            WHERE automation = ${automation}
              AND (expressions IS NULL OR expressions != ${noCrons})
              AND (${Number(!scheduled)} = 1 OR coalesce(chosen, ${Number(cronsOn)}) = 0)
          `,
          { discard: true },
        ),
      ),
    chosen: Effect.orDie(
      Effect.map(
        sql<{ readonly automation: string; readonly chosen: number }>`
          SELECT automation, chosen FROM crons WHERE chosen IS NOT NULL
        `,
        (rows) => new Map(rows.map((row) => [row.automation, row.chosen === 1])),
      ),
    ),
  };
};
