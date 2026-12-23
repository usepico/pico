import * as Schema from "effect/Schema";
import { ImageRef } from "@usepico/images/api";
import { ToolName } from "./tool.ts";

export const ToolCallId = Schema.NonEmptyString.pipe(Schema.brand("ToolCallId"));
export type ToolCallId = typeof ToolCallId.Type;

const Text = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String });

const Thinking = Schema.Struct({ type: Schema.Literal("thinking"), text: Schema.String });

export const CallPart = Schema.Struct({
  type: Schema.Literal("call"),
  id: ToolCallId,
  name: ToolName,
  input: Schema.Json,
});
export type CallPart = typeof CallPart.Type;

const Image = Schema.Struct({ type: Schema.Literal("image"), ...ImageRef.fields });

export const Part = Schema.Union([Text, Image]);
export type Part = typeof Part.Type;

export const ReplyPart = Schema.Union([Text, Thinking, CallPart]);
export type ReplyPart = typeof ReplyPart.Type;

export const callsOf = (parts: ReadonlyArray<ReplyPart>): ReadonlyArray<CallPart> =>
  parts.filter((part) => part.type === "call");

export const textOf = (parts: ReadonlyArray<ReplyPart>): string =>
  parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
