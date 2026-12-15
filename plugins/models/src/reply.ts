import * as Schema from "effect/Schema";
import { ReplyPart } from "./content.ts";
import { ModelError, ModelRef, Usage } from "./model.ts";

export const Reply = Schema.TaggedStruct("Reply", {
  model: ModelRef,
  content: Schema.Array(ReplyPart),
  stop: Schema.Literals(["end", "length"]),
  usage: Usage,
  native: Schema.optionalKey(Schema.Json),
});
export type Reply = typeof Reply.Type;

export const ReplyError = Schema.TaggedStruct("Error", { model: ModelRef, error: ModelError });
export type ReplyError = typeof ReplyError.Type;
