// The phone's SQL driver on an in-memory bun:sqlite database, in place of expo-sqlite.
import { Database, type SQLQueryBindings } from "bun:sqlite";
import type { SqlDriver } from "@usepico/renderer";

export const memorySql = (): SqlDriver => {
  const db = new Database(":memory:", { strict: true });
  const bindings = (params: ReadonlyArray<unknown>) => params as Array<SQLQueryBindings>;
  return {
    rows: async (sql, params) => db.query(sql).all(...bindings(params)) as Array<object>,
    values: async (sql, params) => db.query(sql).values(...bindings(params)),
  };
};
