import * as Schema from "effect/Schema";
import * as Query from "effect/ui/Query";

export const ConnectionState = Schema.Union([
  Schema.TaggedStruct("Connecting", {}),
  Schema.TaggedStruct("Connected", { port: Schema.optional(Schema.Int) }),
  Schema.TaggedStruct("Disconnected", { reason: Schema.String }),
]);
export type ConnectionState = typeof ConnectionState.Type;

export class ConnectionStatus extends Query.StreamService<ConnectionStatus>()(
  "pico/ui-page/ConnectionStatus",
  { success: ConnectionState },
) {}
