import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlConnection from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import { problemOf } from "./contain.tsx";

// What a shell gives the renderer to reach its SQLite database: each call runs one statement with
// its parameters and answers its rows, as objects or as arrays of column values.
export interface SqlDriver {
  readonly rows: (sql: string, params: ReadonlyArray<unknown>) => Promise<ReadonlyArray<object>>;
  readonly values: (
    sql: string,
    params: ReadonlyArray<unknown>,
  ) => Promise<ReadonlyArray<ReadonlyArray<unknown>>>;
}

const driverName = "client-sqlite";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.uninterruptible(
    Effect.tryPromise({
      try: run,
      catch: (cause) =>
        new SqlError.SqlError({
          reason: SqlError.classifySqliteError(cause, {
            message: problemOf(cause),
            operation: "execute",
          }),
        }),
    }),
  );

const make = (driver: SqlDriver) =>
  Effect.gen(function* () {
    const rows = (sql: string, params: ReadonlyArray<unknown>) =>
      attempt(() => driver.rows(sql, params));
    const values = (sql: string, params: ReadonlyArray<unknown>) =>
      attempt(() => driver.values(sql, params));
    const execute: SqlConnection.Connection["execute"] = (sql, params, transformRows) =>
      transformRows === undefined
        ? rows(sql, params)
        : Effect.map(rows(sql, params), transformRows);
    const connection: SqlConnection.Connection = {
      execute,
      executeUnprepared: execute,
      executeRaw: rows,
      executeValues: values,
      executeValuesUnprepared: values,
      executeStream: () => Stream.die(`${driverName} does not stream rows`),
    };
    const { acquirer, borrower, onCommitFailure, transactionAcquirer } =
      SqlClient.makeSqliteAcquirers({
        connection: Effect.succeed(connection),
        semaphore: yield* Semaphore.make(1),
      });
    return yield* SqlClient.make({
      driver: driverName,
      acquirer,
      borrower,
      transactionAcquirer,
      onCommitFailure,
      compiler: Statement.makeCompilerSqlite(),
      releaseSavepoint: (name) => `RELEASE SAVEPOINT ${name}`,
      spanAttributes: [["db.system.name", "sqlite"]],
    });
  });

// SqlClient.make needs Reactivity, which effect marks unstable as it does the rest of effect/sql.
export const sqlClientLayer = (driver: SqlDriver) =>
  Layer.effect(SqlClient.SqlClient, make(driver)).pipe(
    // @effect-diagnostics-next-line unstableApiUsage:off
    Layer.provide(Reactivity.layer),
  );
