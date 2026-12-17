import * as Schema from "effect/Schema";
import { Endpoint, NotRunningReason } from "@usepico/server/protocol";

// What the main process tells the window: the endpoint in pico/server's server.json, or why there
// is none to connect to.
export const Connection = Schema.Union([
  Schema.TaggedStruct("Endpoint", { endpoint: Endpoint }),
  Schema.TaggedStruct("Unreachable", { problem: Schema.String }),
]);
export type Connection = typeof Connection.Type;

// What the preload puts on window.pico. Every answer crosses IPC, so the window decodes it.
export interface Bridge {
  readonly connection: () => Promise<unknown>;
  readonly unopened: (endpoint: unknown) => Promise<unknown>;
  // Runs one statement on the window's SQLite database, answering its rows as objects or arrays.
  readonly sql: (
    sql: string,
    params: ReadonlyArray<unknown>,
    mode: "rows" | "values",
  ) => Promise<unknown>;
}

// Why a websocket did not open, as the main process answers it over IPC. IPC keeps no class
// instance, such as NoAnswer's Duration, so the answer is JSON.
export const UnopenedReason = Schema.toCodecJson(NotRunningReason);
