import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import { ActionFailed, SessionId } from "@pico/plugin-api";

export const Subscribe = Rpc.make("Subscribe", {
  payload: {
    action: Schema.String,
    input: Schema.Json,
    session: Schema.optionalKey(SessionId),
  },
  success: Schema.Json,
  error: ActionFailed,
  stream: true,
}).annotate(Rpc.ParseOptions, { onExcessProperty: "error" });
