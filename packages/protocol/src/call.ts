import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { Outcome, SessionId } from "@pico/plugin-api";

const Millis = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.decodeTo(Schema.Duration, SchemaTransformation.durationFromMillis),
);

export const Call = Rpc.make("Call", {
  payload: {
    action: Schema.String,
    input: Schema.Json,
    session: Schema.optionalKey(SessionId),
    timeout: Schema.optionalKey(Millis),
  },
  success: Outcome,
}).annotate(Rpc.ParseOptions, { onExcessProperty: "error" });
