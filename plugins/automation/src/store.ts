import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { Sqlite } from "@usepico/sqlite";
import { type EndStatus, type Execution, listLimit, type Step, type Summary } from "./api.ts";
import automationTables from "./migrations/0001-automation.ts";

export interface Open {
  readonly id: string;
  readonly automation: string;
}

export interface Saved extends Open {
  readonly payload: Schema.Json;
}

interface NewExecution extends Saved {
  readonly parent: string | null;
  readonly started: number;
}

export interface End {
  readonly status: EndStatus;
  readonly result: Schema.Json;
  readonly error: Schema.Json;
}

interface StepKey {
  readonly execution: string;
  readonly name: string;
  readonly attempt: number;
}

type AsText<A, K extends keyof A> = Omit<A, K> & { readonly [Key in K]: string };

const summary = "id, automation, parent, status, started, ended";
const encoded = (value: Schema.Json) => JSON.stringify(value);
const decoded = (text: string): Schema.Json => JSON.parse(text);
const some = (rows: ReadonlyArray<unknown>) => rows.length > 0;

const store = (sql: SqlClient.SqlClient) => {
  const insert = (
    { id, automation, parent, payload, started }: NewExecution,
    unless: Statement.Fragment,
  ) =>
    Effect.map(
      sql`
        INSERT INTO executions (id, automation, parent, payload, started)
        SELECT ${id}, ${automation}, ${parent}, ${encoded(payload)}, ${started}
        WHERE NOT EXISTS (${unless})
        ON CONFLICT (id) DO NOTHING
        RETURNING id
      `,
      some,
    );
  const recordDue = (automation: string, due: number) => sql`
    INSERT INTO crons (automation, due) VALUES (${automation}, ${due})
    ON CONFLICT (automation) DO UPDATE SET due = excluded.due
  `;
  const atomically = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.orDie(sql.withTransaction(effect));
  return {
    insert: (execution: NewExecution, unlessInterrupting: string | null) =>
      Effect.orDie(
        insert(
          execution,
          sql`SELECT 1 FROM executions WHERE id = ${unlessInterrupting} AND interrupting = 1`,
        ),
      ),
    // Answers false when the cron run before it still runs.
    insertDue: (execution: NewExecution, due: number) =>
      atomically(
        Effect.andThen(
          recordDue(execution.automation, due),
          insert(
            execution,
            sql`
              SELECT 1 FROM executions
              WHERE automation = ${execution.automation} AND status = 'running' AND instr(id, '@') > 0
            `,
          ),
        ),
      ),
    recordDue: (automation: string, due: number) => Effect.orDie(recordDue(automation, due)),
    lastDue: (automation: string) =>
      Effect.orDie(
        Effect.map(
          sql<{ readonly due: number }>`SELECT due FROM crons WHERE automation = ${automation}`,
          ([row]) => row?.due,
        ),
      ),
    find: (id: string) =>
      Effect.orDie(
        Effect.map(
          sql<Summary>`SELECT ${sql.literal(summary)} FROM executions WHERE id = ${id}`,
          ([row]) => row,
        ),
      ),
    get: (id: string) =>
      atomically(
        Effect.gen(function* () {
          const [row] = yield* sql<
            AsText<Omit<Execution, "steps">, "payload" | "result" | "error">
          >`
            SELECT ${sql.literal(summary)}, payload, result, error FROM executions WHERE id = ${id}
          `;
          if (row === undefined) return null;
          const steps = yield* sql<AsText<Step, "result" | "error">>`
            SELECT name, attempt, status, result, error, started, ended FROM steps
            WHERE execution = ${id} ORDER BY rowid
          `;
          return {
            ...row,
            payload: decoded(row.payload),
            result: decoded(row.result),
            error: decoded(row.error),
            steps: steps.map((step) => ({
              ...step,
              result: decoded(step.result),
              error: decoded(step.error),
            })),
          };
        }),
      ),
    list: (automation: string | undefined) =>
      Effect.orDie(sql<Summary>`
        SELECT ${sql.literal(summary)} FROM executions
        ${automation === undefined ? sql.literal("") : sql`WHERE automation = ${automation}`}
        ORDER BY started DESC, id DESC LIMIT ${listLimit}
      `),
    running: Effect.orDie(
      Effect.map(
        sql<AsText<Saved, "payload">>`
          SELECT id, automation, payload FROM executions WHERE status = 'running'
        `,
        (rows) => rows.map((row) => ({ ...row, payload: decoded(row.payload) })),
      ),
    ),
    isInterrupting: (id: string) =>
      Effect.orDie(
        Effect.map(sql`SELECT 1 FROM executions WHERE id = ${id} AND interrupting = 1`, some),
      ),
    // Marks the execution and all it started, and answers those it marked, parents first. What an
    // execution marked before started since then undoes its steps, so it goes on.
    interrupt: (id: string) =>
      atomically(
        Effect.gen(function* () {
          const marked = yield* sql<Open>`
            WITH RECURSIVE tree (id, depth) AS (
              SELECT id, 0 FROM executions
              WHERE id = ${id} AND status = 'running' AND interrupting = 0
              UNION ALL
              SELECT child.id, depth + 1 FROM executions child JOIN tree ON child.parent = tree.id
              WHERE child.interrupting = 0
            )
            SELECT id, automation FROM executions JOIN tree USING (id)
            WHERE status = 'running' ORDER BY depth
          `;
          yield* Effect.forEach(
            marked,
            (each) => sql`UPDATE executions SET interrupting = 1 WHERE id = ${each.id}`,
            { discard: true },
          );
          return marked;
        }),
      ),
    end: (id: string, { status, result, error }: End, at: number) =>
      atomically(
        Effect.andThen(
          sql`
            UPDATE executions
            SET status = ${status}, result = ${encoded(result)}, error = ${encoded(error)}, ended = ${at}
            WHERE id = ${id}
          `,
          sql`
            UPDATE steps SET status = 'interrupted', ended = ${at}
            WHERE execution = ${id} AND status = 'running'
          `,
        ),
      ),
    startStep: ({ execution, name, attempt }: StepKey, at: number) =>
      Effect.orDie(sql`
        INSERT INTO steps (execution, name, attempt, started)
        VALUES (${execution}, ${name}, ${attempt}, ${at})
        ON CONFLICT (execution, name, attempt) DO NOTHING
      `),
    endStep: ({ execution, name, attempt }: StepKey, { status, result, error }: End, at: number) =>
      Effect.orDie(sql`
        UPDATE steps
        SET status = ${status}, result = ${encoded(result)}, error = ${encoded(error)}, ended = ${at}
        WHERE execution = ${execution} AND name = ${name} AND attempt = ${attempt}
          AND status = 'running'
      `),
  };
};

export type Store = ReturnType<typeof store>;

export const openStore = (dir: string) =>
  Effect.map(
    Sqlite.open(`${dir}/automation.db`, { "0001_automation": automationTables }),
    (sql) => ({
      sql,
      store: store(sql),
    }),
  );
