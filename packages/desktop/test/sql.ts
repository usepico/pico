// The main process's side of the window's SQL bridge, on an in-memory bun:sqlite database.
import { Database, type SQLQueryBindings } from "bun:sqlite";
import type { Bridge } from "@usepico/desktop/main";

export const memorySql = (): Bridge["sql"] => {
  const db = new Database(":memory:", { strict: true });
  return async (sql, params, mode) => {
    const query = db.query(sql);
    const bindings = params as Array<SQLQueryBindings>;
    return mode === "rows" ? query.all(...bindings) : query.values(...bindings);
  };
};
