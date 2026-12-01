import * as Schema from "effect/Schema";
import { ActionName, CallId, Seq } from "./ids.ts";
import { ModelRef } from "./model.ts";

export const Json = Schema.Json;
export type Json = Schema.Json;

export const Text = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String });
export type Text = typeof Text.Type;

export const Thinking = Schema.Struct({ type: Schema.Literal("thinking"), text: Schema.String });
export type Thinking = typeof Thinking.Type;

export const CallPart = Schema.Struct({
  type: Schema.Literal("call"),
  id: CallId,
  action: ActionName,
  input: Json,
});
export type CallPart = typeof CallPart.Type;

const Image = Schema.Struct({
  type: Schema.Literal("image"),
  mime: Schema.String,
  data: Schema.Uint8ArrayFromBase64,
});

export const Part = Schema.Union([Text, Image]);
export type Part = typeof Part.Type;

export const ReplyPart = Schema.Union([Text, Thinking, CallPart]);

export const Message = Schema.Union([
  Schema.Struct({ role: Schema.Literal("user"), seq: Seq, parts: Schema.Array(Part) }),
  Schema.Struct({
    role: Schema.Literal("assistant"),
    seq: Seq,
    model: ModelRef,
    parts: Schema.Array(ReplyPart),
    native: Schema.optionalKey(Json),
  }),
  Schema.Struct({
    role: Schema.Literal("result"),
    seq: Seq,
    call: CallId,
    failed: Schema.Boolean,
    parts: Schema.Array(Part),
  }),
]);
export type Message = typeof Message.Type;
