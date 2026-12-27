import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { Line } from "../api.ts";
import type { Atomically } from "../store.ts";
import { keys, type Wake } from "../feed/wake.ts";

export type NewLine = Omit<Line, "seq"> & { readonly execution: string };

export const logStore = (sql: SqlClient.SqlClient, atomically: Atomically, wake: Wake) => ({
  // Skips a line of an execution that is deleted, whose body left a fiber behind.
  addLines: (lines: ReadonlyArray<NewLine>) =>
    atomically(
      Effect.forEach(
        lines,
        ({ execution, at, level, step, attempt, text }) => sql<{ readonly execution: string }>`
          INSERT INTO log (execution, at, level, step, attempt, text)
          SELECT id, ${at}, ${level}, ${step}, ${attempt}, ${text}
          FROM executions WHERE id = ${execution}
          RETURNING execution
        `,
      ),
    ).pipe(
      Effect.flatMap((saved) =>
        wake([...new Set(saved.flat().map(({ execution }) => keys.lines(execution)))]),
      ),
    ),
  bodyLines: (execution: string) =>
    Effect.orDie(sql<Pick<Line, "level" | "text">>`
      SELECT level, text FROM log WHERE execution = ${execution} AND step IS NULL
    `),
  log: (execution: string, after: number, limit: number) =>
    Effect.orDie(sql<Line>`
      SELECT seq, at, level, step, attempt, text FROM log
      WHERE execution = ${execution} AND seq > ${after} ORDER BY seq LIMIT ${limit}
    `),
});
