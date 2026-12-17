// A shell's SQL driver on bun:sqlite. A relaunch is a new driver over the same database.
import { Database, type SQLQueryBindings } from "bun:sqlite";
import type { SqlDriver } from "@usepico/renderer";

export const sqliteDriver = (
  db = new Database(":memory:", { strict: true }),
): SqlDriver & { readonly db: Database } => {
  const bindings = (params: ReadonlyArray<unknown>) => params as Array<SQLQueryBindings>;
  return {
    db,
    rows: async (sql, params) => db.query(sql).all(...bindings(params)) as Array<object>,
    values: async (sql, params) => db.query(sql).values(...bindings(params)),
  };
};
