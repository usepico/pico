import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import type * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { Sqlite } from "@usepico/sqlite";
import { type EndStatus, type Execution, type Summary } from "./api.ts";
import { logStore } from "./log/store.ts";
import { retentionStore } from "./retention/store.ts";
import { errorLine } from "./label/text.ts";
import { type AsText, decoded, summary, viewStore } from "./feed/views.ts";
import { keys, type Wake, wakeKeys } from "./feed/wake.ts";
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
  // Runs only when the execution is saved.
  readonly label: Effect.Effect<string | null>;
  // Started to undo a step of its parent.
  readonly compensates: boolean;
  readonly started: number;
}

export interface End {
  readonly status: EndStatus;
  readonly result: Schema.Json;
  readonly error: Schema.Json;
}

export interface StepKey {
  readonly execution: string;
  readonly name: string;
  readonly attempt: number;
}

interface AskedSlot extends StepKey {
  readonly group: string;
  readonly priority: number;
}

const encoded = (value: Schema.Json) => JSON.stringify(value);
const some = (rows: ReadonlyArray<unknown>) => rows.length > 0;

// What the cron loop counts an automation by: the due time to count from, and the crons it counts, as the
// text noCrons or the one of the expressions that crons.ts makes.
export interface Counting {
  readonly automation: string;
  readonly from: number;
  readonly key: string;
}

export const noCrons = "[]";

export type Atomically = <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A>;

const store = (sql: SqlClient.SqlClient, ends: Reactivity.Reactivity) => {
  const wake: Wake = (woken) => ends.invalidate(woken);
  const insert = (
    { id, automation, parent, label, compensates, payload, started }: NewExecution,
    unless: Statement.Fragment,
  ) =>
    Effect.gen(function* () {
      const free = some(
        yield* sql`
          SELECT 1 WHERE NOT EXISTS (${unless}) AND NOT EXISTS (SELECT 1 FROM executions WHERE id = ${id})
        `,
      );
      if (!free) return false;
      yield* sql`
        INSERT INTO executions (id, automation, parent, label, compensates, payload, started)
        VALUES (
          ${id}, ${automation}, ${parent}, ${yield* label}, ${Number(compensates)},
          ${encoded(payload)}, ${started}
        )
      `;
      return true;
    });
  const left = (execution: string) => (rows: ReadonlyArray<{ readonly group: string }>) =>
    some(rows)
      ? wake(
          wakeKeys.slots(
            execution,
            rows.map(({ group }) => group),
          ),
        )
      : Effect.void;
  const wakeIfNew =
    ({ id, automation, parent }: NewExecution) =>
    (isNew: boolean) =>
      isNew ? wake(wakeKeys.execution({ id, automation, parent })) : Effect.void;
  const claim = ({ automation, from, key }: Counting, due: number) => sql`
    UPDATE crons SET due = ${due}
    WHERE automation = ${automation} AND due = ${from} AND expressions = ${key}
    RETURNING 1
  `;
  const atomically: Atomically = (effect) => Effect.orDie(sql.withTransaction(effect));
  return {
    ...logStore(sql, atomically, wake),
    ...retentionStore(sql, atomically, wake),
    ...viewStore(sql, atomically, ends),
    insert: (execution: NewExecution) =>
      atomically(insert(execution, sql`SELECT 1 WHERE 0`)).pipe(Effect.tap(wakeIfNew(execution))),
    // Records that user uses the child, also one that exists already. An interrupted user starts no child
    // but to undo a step.
    insertChild: (child: NewExecution, user: string) =>
      atomically(
        Effect.tap(
          insert(
            child,
            sql`
              SELECT 1 FROM executions
              WHERE id = ${user} AND interrupting = 1 AND ${Number(child.compensates)} = 0
            `,
          ),
          () => sql`
            INSERT OR IGNORE INTO uses (user, used)
            SELECT ${user}, id FROM executions WHERE id = ${child.id}
          `,
        ),
      ).pipe(Effect.tap(wakeIfNew(child))),
    // Answers "stale" when the counting it was made from has changed since, "skipped" when the cron run
    // before it still runs, and "saved" otherwise. The check and the save are one transaction, so a switch
    // that has answered off lets no run begin.
    insertDue: (execution: NewExecution, due: number, counting: Counting) =>
      atomically(
        Effect.gen(function* () {
          if (!some(yield* claim(counting, due))) return "stale" as const;
          const isNew = yield* insert(
            execution,
            sql`
              SELECT 1 FROM executions
              WHERE automation = ${execution.automation} AND status = 'running' AND instr(id, '@') > 0
            `,
          );
          return isNew ? ("saved" as const) : ("skipped" as const);
        }),
      ).pipe(Effect.tap((saved) => wakeIfNew(execution)(saved === "saved"))),
    // Counts the due time as passed without a run, as when its payload could not be made.
    skipDue: (counting: Counting, due: number) => Effect.orDie(claim(counting, due)),
    // Settles what the cron loop counts for an automation, from what its crons function answered and the
    // user's choice in the same transaction. A cron counts from the due time recorded; from now when the
    // crons it counts are other than the ones recorded, so that nothing missed is run; and from `first` when
    // none is recorded. `from` is null when there is nothing to count from now.
    countFor: (automation: string, answered: string, defaultOn: boolean, first: number, now: number) =>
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
            return { on, from: from(first) };
          }
          if (row.expressions === counted) return { on, from: from(row.due) };
          if (row.expressions === null) {
            yield* sql`UPDATE crons SET expressions = ${counted} WHERE automation = ${automation}`;
            return { on, from: from(row.due) };
          }
          yield* sql`
            UPDATE crons SET due = ${now}, expressions = ${counted} WHERE automation = ${automation}
          `;
          return { on, from: null };
        }),
      ),
    // Saves the user's choice. When it turns the crons off, no run counts for them any more; when it turns
    // them on, they count from now. A choice that changes nothing leaves the counting as it is.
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
    chosen: Effect.orDie(
      Effect.map(
        sql<{ readonly automation: string; readonly chosen: number }>`
          SELECT automation, chosen FROM crons WHERE chosen IS NOT NULL
        `,
        (rows) => new Map(rows.map((row) => [row.automation, row.chosen === 1])),
      ),
    ),
    find: (id: string) =>
      Effect.orDie(
        Effect.map(
          sql<Summary>`SELECT ${sql.literal(summary)} FROM executions WHERE id = ${id}`,
          ([row]) => row,
        ),
      ),
    // How the execution stands now, and again once its end is saved; undefined when there is none.
    outcomes: (id: string) =>
      ends.stream(
        [id],
        Effect.orDie(
          Effect.map(
            sql<AsText<Pick<Execution, "status" | "result" | "error">, "result" | "error">>`
              SELECT status, result, error FROM executions WHERE id = ${id}
            `,
            ([row]) => row && { ...row, result: decoded(row.result), error: decoded(row.error) },
          ),
        ),
      ),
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
    // Marks the execution and all it started, except to undo a step, since an undo has to finish.
    // Answers those still running, parents first.
    interrupt: (id: string) =>
      atomically(
        Effect.gen(function* () {
          const marked = yield* sql<Open>`
            WITH RECURSIVE tree (id, depth) AS (
              SELECT id, 0 FROM executions WHERE id = ${id} AND status = 'running'
              UNION ALL
              SELECT child.id, depth + 1 FROM executions child JOIN tree ON child.parent = tree.id
              WHERE child.compensates = 0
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
        Effect.gen(function* () {
          const [ended] = yield* sql<Pick<NewExecution, "automation" | "parent">>`
            UPDATE executions
            SET status = ${status}, result = ${encoded(result)}, error = ${encoded(error)},
              error_line = ${status === "failed" ? errorLine(error) : null}, ended = ${at}
            WHERE id = ${id}
            RETURNING automation, parent
          `;
          yield* sql`
            UPDATE steps SET status = 'interrupted', ended = ${at}
            WHERE execution = ${id} AND status = 'running'
          `;
          const freed = yield* sql<{ readonly group: string }>`
            DELETE FROM slots WHERE execution = ${id} RETURNING "group"
          `;
          return { ended, groups: freed.map(({ group }) => group) };
        }),
      ).pipe(
        Effect.tap(({ ended, groups }) =>
          ended === undefined
            ? Effect.void
            : wake([...wakeKeys.execution({ id, ...ended }), ...wakeKeys.slots(id, groups)]),
        ),
        (saved) => ends.mutation([id], saved),
      ),
    startStep: ({ execution, name, attempt }: StepKey, at: number) =>
      Effect.orDie(sql`
        INSERT INTO steps (execution, name, attempt, started)
        VALUES (${execution}, ${name}, ${attempt}, ${at})
        ON CONFLICT (execution, name, attempt) DO NOTHING
        RETURNING name
      `).pipe(Effect.tap((rows) => (some(rows) ? wake(wakeKeys.step(execution)) : Effect.void))),
    endStep: ({ execution, name, attempt }: StepKey, { status, result, error }: End, at: number) =>
      Effect.orDie(sql`
        UPDATE steps
        SET status = ${status}, result = ${encoded(result)}, error = ${encoded(error)}, ended = ${at}
        WHERE execution = ${execution} AND name = ${name} AND attempt = ${attempt}
          AND status = 'running'
        RETURNING name
      `).pipe(Effect.tap((rows) => (some(rows) ? wake(wakeKeys.step(execution)) : Effect.void))),
    // Answers whether the execution holds the slot. One that asks again keeps its place in the line,
    // with the group and the priority it asked for first.
    enterSlot: (
      asked: AskedSlot,
      groups: ReadonlyMap<string, number>,
      automations: ReadonlyArray<string>,
      at: number,
    ) =>
      atomically(
        Effect.gen(function* () {
          const { execution, name, attempt } = asked;
          // since is the time of this ask only for a row it has just made, or one taken in this very
          // millisecond, so that a first ask wakes the streams without a read of its own.
          const [{ group, state, fresh } = { ...asked, state: "waiting", fresh: 1 }] = yield* sql<
            Pick<AskedSlot, "group"> & { readonly state: string; readonly fresh: number }
          >`
            INSERT INTO slots (execution, name, attempt, "group", priority, since)
            VALUES (${execution}, ${name}, ${attempt}, ${asked.group}, ${asked.priority}, ${at})
            ON CONFLICT (execution, name) DO UPDATE SET attempt = excluded.attempt
            RETURNING "group", state, since = ${at} AS fresh
          `;
          const taken = some(
            yield* sql`
              UPDATE slots SET state = 'held', since = ${at}
              WHERE execution = ${execution} AND name = ${name} AND state = 'waiting' AND rowid IN (
                SELECT slots.rowid FROM slots JOIN executions ON id = execution
                WHERE "group" = ${group} AND state = 'waiting' AND ${sql.in("automation", automations)}
                ORDER BY priority DESC, slots.rowid
                LIMIT max(0, ${groups.get(group) ?? 1} - (
                  SELECT count(*) FROM slots WHERE "group" = ${group} AND state = 'held'
                ))
              )
              RETURNING 1
            `,
          );
          return { held: taken || state === "held", group, changed: taken || fresh === 1 };
        }),
      ).pipe(
        Effect.tap(({ group, changed }) =>
          changed ? wake(wakeKeys.slots(asked.execution, [group])) : Effect.void,
        ),
        Effect.map(({ held }) => held),
      ),
    leaveLine: ({ execution, name }: AskedSlot) =>
      Effect.orDie(sql<{ readonly group: string }>`
        DELETE FROM slots WHERE execution = ${execution} AND name = ${name} AND state = 'waiting'
        RETURNING "group"
      `).pipe(Effect.tap(left(execution))),
    // A replay gives the slot of an earlier attempt back again, while a later attempt may hold it.
    leaveSlot: ({ execution, name, attempt }: StepKey) =>
      Effect.orDie(sql<{ readonly group: string }>`
        DELETE FROM slots
        WHERE execution = ${execution} AND name = ${name} AND attempt = ${attempt}
        RETURNING "group"
      `).pipe(Effect.tap(left(execution))),
  };
};

export type Store = ReturnType<typeof store>;

export const openStore = (dir: string) =>
  Effect.gen(function* () {
    const sql = yield* Sqlite.open(`${dir}/automation.db`, {
      "0001_automation": automationTables,
    });
    return { sql, store: store(sql, yield* Reactivity.make) };
  });
