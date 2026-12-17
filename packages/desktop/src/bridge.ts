import * as Schema from "effect/Schema";
import { Endpoint } from "@usepico/server/protocol";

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
}
