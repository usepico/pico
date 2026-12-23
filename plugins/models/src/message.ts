import * as Schema from "effect/Schema";
import { Part, ReplyPart, ToolCallId } from "./content.ts";
import { ModelRef } from "./model.ts";
import type { Reply } from "./reply.ts";

export const Message = Schema.Union([
  Schema.Struct({ role: Schema.Literal("user"), parts: Schema.Array(Part) }),
  Schema.Struct({
    role: Schema.Literal("assistant"),
    model: ModelRef,
    parts: Schema.Array(ReplyPart),
    native: Schema.optionalKey(Schema.Json),
  }),
  Schema.Struct({
    role: Schema.Literal("result"),
    call: ToolCallId,
    failed: Schema.Boolean,
    parts: Schema.Array(Part),
  }),
]);
export type Message = typeof Message.Type;

export const assistantMessage = (reply: Reply): Message => ({
  role: "assistant",
  model: reply.model,
  parts: reply.content,
  ...(reply.native === undefined ? {} : { native: reply.native }),
});
