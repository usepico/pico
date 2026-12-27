import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Reactivity from "effect/reactivity/Reactivity";
import type * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { type Execution, type Line, listLimit, type Slot, type Step, type Summary } from "./api.ts";
import { live, watched } from "./live.ts";
import type { Atomically } from "./store.ts";
import { keys } from "./wake.ts";

type AsText<A, K extends keyof A> = Omit<A, K> & { readonly [Key in K]: string };

const decoded = (text: string): Schema.Json => JSON.parse(text);

export const summary =
  "id, automation, parent, label, status, error_line AS errorLine, started, ended";

const tailPage = 1000;

interface Ref {
  readonly id: string;
  readonly automation: string;
  readonly label: string | null;
}

type Doing =
  | { readonly _tag: "WaitingForSlot"; readonly group: string; readonly since: number }
  | { readonly _tag: "RunningStep"; readonly name: string; readonly since: number }
  | ({ readonly _tag: "RunningChild"; readonly since: number } & Ref);

export interface Running extends Summary {
  readonly doing: Doing | null;
}

export const viewStore = (
  sql: SqlClient.SqlClient,
  atomically: Atomically,
  ends: Reactivity.Reactivity,
) => {
  const readExecution = (id: string) =>
    Effect.gen(function* () {
      const [row] = yield* sql<
        AsText<Omit<Execution, "steps" | "slots">, "payload" | "result" | "error">
      >`
        SELECT ${sql.literal(summary)}, payload, result, error FROM executions WHERE id = ${id}
      `;
      if (row === undefined) return null;
      const steps = yield* sql<AsText<Step, "result" | "error">>`
        SELECT name, attempt, status, result, error, started, ended FROM steps
        WHERE execution = ${id} ORDER BY rowid
      `;
      const slots = yield* sql<Slot>`
        SELECT name, "group", priority, state, since FROM slots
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
        slots,
      };
    });

  const followed = (id: string) =>
    atomically(
      Effect.gen(function* () {
        const execution = yield* readExecution(id);
        if (execution === null) return null;
        const children = yield* sql<Summary>`
          SELECT ${sql.literal(summary)} FROM executions WHERE parent = ${id} ORDER BY rowid
        `;
        const [parentOf = null] =
          execution.parent === null
            ? []
            : yield* sql<Ref>`
                SELECT id, automation, label FROM executions WHERE id = ${execution.parent}
              `;
        const waiting = [
          ...new Set(
            execution.slots.filter((slot) => slot.state === "waiting").map((slot) => slot.group),
          ),
        ];
        const holders = yield* Effect.forEach(waiting, (group) =>
          Effect.map(
            sql<Ref>`
              SELECT id, automation, label FROM slots JOIN executions ON id = execution
              WHERE "group" = ${group} AND state = 'held' AND id <> ${id} ORDER BY slots.rowid
            `,
            (executions) => ({ group, executions }),
          ),
        );
        return { ...execution, parentOf, children, holders };
      }),
    ).pipe(Effect.orDie);

  const list = (automation: string | undefined) =>
    Effect.orDie(sql<Summary>`
      SELECT ${sql.literal(summary)} FROM executions
      ${automation === undefined ? sql.literal("") : sql`WHERE automation = ${automation}`}
      ORDER BY rowid DESC LIMIT ${listLimit}
    `);

  const overview = (
    automations: ReadonlyArray<string>,
    nextDue: (automation: string, now: number) => number | null,
  ) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      atomically(
        Effect.gen(function* () {
          const running = yield* sql<Summary>`
          SELECT ${sql.literal(summary)} FROM executions WHERE status = 'running' ORDER BY rowid DESC
        `;
          const waiting = yield* sql<{ execution: string; group: string; since: number }>`
          SELECT execution, "group", since FROM slots WHERE state = 'waiting'
        `;
          const steps = yield* sql<{ execution: string; name: string; started: number }>`
          SELECT execution, name, started FROM steps WHERE status = 'running' ORDER BY rowid
        `;
          const slotOf = new Map(waiting.map((slot) => [slot.execution, slot]));
          const stepOf = new Map(steps.map((step) => [step.execution, step]));
          const childOf = new Map<string, Summary>();
          // Newest first, so the first child seen is the newest.
          for (const each of running)
            if (each.parent !== null && !childOf.has(each.parent)) childOf.set(each.parent, each);
          const doing = ({ id }: Summary): Doing | null => {
            const slot = slotOf.get(id);
            if (slot !== undefined)
              return { _tag: "WaitingForSlot", group: slot.group, since: slot.since };
            const step = stepOf.get(id);
            if (step !== undefined)
              return { _tag: "RunningStep", name: step.name, since: step.started };
            const child = childOf.get(id);
            return child === undefined
              ? null
              : {
                  _tag: "RunningChild",
                  id: child.id,
                  automation: child.automation,
                  label: child.label,
                  since: child.started,
                };
          };
          return yield* Effect.forEach(automations, (automation) =>
            Effect.map(
              sql<Summary>`
              SELECT ${sql.literal(summary)} FROM executions
              WHERE automation = ${automation} AND status <> 'running' ORDER BY rowid DESC LIMIT 1
            `,
              ([last = null]) => ({
                automation,
                next: nextDue(automation, now),
                running: running
                  .filter((each) => each.automation === automation)
                  .map((each): Running => ({ ...each, doing: doing(each) })),
                last,
              }),
            ),
          );
        }),
      ),
    ).pipe(Effect.orDie);

  return {
    get: (id: string) => Effect.orDie(atomically(readExecution(id))),
    list,
    overview,
    watchList: (automation: string | undefined) =>
      watched(
        ends,
        () => [automation === undefined ? keys.executions : keys.automation(automation)],
        list(automation),
      ),
    watchOverview: (
      automations: ReadonlyArray<string>,
      nextDue: (automation: string, now: number) => number | null,
    ) =>
      watched(
        ends,
        () => [keys.executions, keys.activity, keys.due],
        overview(automations, nextDue),
      ),
    follow: (id: string) =>
      watched(
        ends,
        (answer) => [
          keys.execution(id),
          ...(answer?.holders ?? []).map(({ group }) => keys.group(group)),
        ],
        followed(id),
      ),
    tail: (id: string, after: number) =>
      live<number, ReadonlyArray<Line>>(
        ends,
        after,
        () => [keys.lines(id)],
        (cursor) =>
          Effect.map(
            Effect.orDie(sql<Line>`
              SELECT seq, at, level, step, attempt, text FROM log
              WHERE execution = ${id} AND seq > ${cursor} ORDER BY seq LIMIT ${tailPage}
            `),
            (lines) => ({
              items: lines.length === 0 ? [] : [lines],
              state: lines.at(-1)?.seq ?? cursor,
              again: lines.length === tailPage,
            }),
          ),
      ),
    due: ends.invalidate([keys.due]),
  };
};
