// The window's SQLite database, which the main process opens and the window reaches over IPC.
// @effect-diagnostics nodeBuiltinImport:off
// oxlint-disable-next-line import/no-nodejs-modules -- Electron's main process runs Node, whose node:sqlite is the only SQLite it has
import { constants, DatabaseSync, type StatementSync } from "node:sqlite";
// @effect-diagnostics nodeBuiltinImport:error
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export const SqlCall = Schema.Tuple([
  // Which load of the window sends the statement; each load takes a new one.
  Schema.Int,
  Schema.String,
  Schema.Array(Schema.Union([Schema.Null, Schema.Finite, Schema.String, Schema.Uint8Array])),
  Schema.Literals(["rows", "values"]),
]);
export type SqlCall = typeof SqlCall.Type;

const statementCacheSize = 256;

// ATTACH, and VACUUM INTO, which SQLite authorizes as one, would write a file the window names.
const fileActions = new Set([constants.SQLITE_ATTACH, constants.SQLITE_DETACH]);

const connect = (file: string) => {
  const db = new DatabaseSync(file);
  db.setAuthorizer((action) =>
    fileActions.has(action) ? constants.SQLITE_DENY : constants.SQLITE_OK,
  );
  return db;
};

// A database that does not open fails each statement the window sends, and leaves the window open.
export const openClientDb = (file: string) => {
  const opened = Result.try({
    try: () => connect(file),
    catch: (error) =>
      `Cannot open ${file}: ${error instanceof Error ? error.message : String(error)}`,
  });
  const statements = new Map<string, StatementSync>();
  const prepare = (db: DatabaseSync, sql: string) => {
    const cached = statements.get(sql);
    if (cached !== undefined) return cached;
    if (statements.size >= statementCacheSize) statements.clear();
    const statement = db.prepare(sql);
    statements.set(sql, statement);
    return statement;
  };
  const rollback = () => {
    if (Result.isSuccess(opened) && opened.success.isTransaction) opened.success.exec("ROLLBACK");
  };
  let current = 0;
  return {
    // A window that loads again leaves behind any transaction its last load had open.
    load: () => {
      rollback();
      current += 1;
      return current;
    },
    run: ([load, sql, params, mode]: SqlCall): ReadonlyArray<unknown> => {
      if (Result.isFailure(opened)) throw new Error(opened.failure);
      if (load !== current)
        throw new Error("a page the window has since reloaded cannot use the client database");
      const statement = prepare(opened.success, sql);
      if (statement.columns().length === 0) {
        statement.run(...params);
        return [];
      }
      statement.setReturnArrays(mode === "values");
      return statement.all(...params);
    },
    close: () => {
      rollback();
      if (Result.isSuccess(opened)) opened.success.close();
    },
  };
};
