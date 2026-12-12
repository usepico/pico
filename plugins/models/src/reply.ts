import * as Schema from "effect/Schema";
import type { AssistantMessage } from "@oh-my-pi/pi-ai/types";
import { ReplyPart } from "./content.ts";
import { ModelError, ModelRef, Usage } from "./model.ts";
import { nativeOf } from "./native.ts";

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

export const replyOf = (
  model: ModelRef,
  message: AssistantMessage,
  content: ReadonlyArray<ReplyPart>,
): Reply => ({
  _tag: "Reply",
  model,
  content,
  stop: message.stopReason === "length" ? "length" : "end",
  usage: {
    input: message.usage.input,
    output: message.usage.output,
    cacheRead: message.usage.cacheRead,
    cacheWrite: message.usage.cacheWrite,
  },
  native: nativeOf(message),
});
