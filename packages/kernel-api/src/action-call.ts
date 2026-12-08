import * as Schema from "effect/Schema";
import { type Call, CallSchema } from "./call.ts";

const DecisionSchema = Schema.Union([
  Schema.TaggedStruct("Continue", { input: Schema.Json }),
  Schema.TaggedStruct("Block", { message: Schema.String }),
]);
export type Decision = typeof DecisionSchema.Type;

export const Decision = {
  continue: (input: Schema.Json): Decision => ({ _tag: "Continue", input }),
  block: (message: string): Decision => ({ _tag: "Block", message }),
};

export interface ActionCall {
  readonly call: Call;
  readonly decision: Decision;
}

export const ActionCall: Schema.Codec<ActionCall, unknown> = Schema.Struct({
  call: CallSchema,
  decision: DecisionSchema,
});
