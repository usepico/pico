import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Statement from "effect/sql/Statement";

// SqlClient hands the database worker one statement at a time, so what still waits when the page
// reloads is lost, while the worker runs all it was handed. As the page goes, this hands it the
// statements given here, each on its own and outside any transaction. A window that closes can end the
// worker before it ran them, so its shell waits for DraftStore.written first.
export class Leaving extends Context.Service<
  Leaving,
  {
    readonly run: (
      statements: () => ReadonlyArray<Statement.Statement<unknown>>,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("pico/ui-page/Leaving") {
  static readonly through = (hand: (sql: string, params: ReadonlyArray<unknown>) => void) =>
    Leaving.of({
      run: (statements) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const leave = () => {
              const last = statements().map((statement) => statement.compile());
              // Another writer's open transaction would take the statements with it. Without one the
              // worker only answers an error.
              if (last.length > 0) hand("ROLLBACK", []);
              for (const [sql, params] of last) hand(sql, params);
            };
            addEventListener("pagehide", leave);
            return leave;
          }),
          (leave) => Effect.sync(() => removeEventListener("pagehide", leave)),
        ),
    });
}
