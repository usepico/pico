import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { ActionFailed, Outcome } from "@usepico/kernel-api";
import { Call as RootCall } from "@usepico/ui-api";

export const protocolVersion = 2;

const Initialize = Rpc.make("Initialize", {
  payload: { protocolVersion: Schema.Int },
  success: Schema.Struct({
    protocolVersion: Schema.Int,
    roots: Schema.optionalKey(Schema.Array(RootCall)),
  }),
}).annotate(Rpc.ParseOptions, { onExcessProperty: "error" });

const Millis = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.decodeTo(Schema.Duration, SchemaTransformation.durationFromMillis),
);

const Call = Rpc.make("Call", {
  payload: {
    action: Schema.String,
    input: Schema.Json,
    timeout: Schema.optionalKey(Millis),
  },
  success: Outcome,
}).annotate(Rpc.ParseOptions, { onExcessProperty: "error" });

export const Ready = Schema.TaggedStruct("Ready", {});
export const Item = Schema.TaggedStruct("Item", { value: Schema.Json });

const Subscribe = Rpc.make("Subscribe", {
  payload: { action: Schema.String, input: Schema.Json },
  success: Schema.Union([Ready, Item]),
  error: ActionFailed,
  stream: true,
}).annotate(Rpc.ParseOptions, { onExcessProperty: "error" });

export class ServerRpcs extends RpcGroup.make(Initialize, Call, Subscribe) {}
