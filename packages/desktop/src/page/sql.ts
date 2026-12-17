import * as Schema from "effect/Schema";
import type { SqlDriver } from "@usepico/renderer";
import type { Bridge } from "../bridge.ts";

const Rows = Schema.Array(Schema.Record(Schema.String, Schema.Unknown));
const Values = Schema.Array(Schema.Array(Schema.Unknown));

// The window's SQL driver: each statement runs in the main process, on the database in userData.
export const bridgeSql = (run: Bridge["sql"]): SqlDriver => ({
  rows: async (sql, params) => Schema.decodeUnknownSync(Rows)(await run(sql, params, "rows")),
  values: async (sql, params) => Schema.decodeUnknownSync(Values)(await run(sql, params, "values")),
});
