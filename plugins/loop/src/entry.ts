import * as Schema from "effect/Schema";
import { ActionName, PluginName } from "@pico/kernel-api";
import { ModelRef, Reply, ReplyError, ToolCallId } from "@pico/plugin-models/api";
import { Seq } from "@pico/plugin-transcript/api";
import { InputId } from "./input-id.ts";

export const SessionModel = Schema.Struct({ model: ModelRef });

export const Input = Schema.Struct({
  from: PluginName,
  text: Schema.String,
  notice: Schema.optionalKey(Schema.Literal(true)),
});

export const RunStart = Schema.Struct({});

export const ModelResult = Schema.Union([
  Schema.Struct({ ...Reply.fields, seen: Seq }),
  Schema.Struct({ ...ReplyError.fields, seen: Seq }),
]);
export type ModelResult = typeof ModelResult.Type;

export const Answer = Schema.Struct({
  failed: Schema.Boolean,
  text: Schema.String,
  action: Schema.optionalKey(ActionName),
  output: Schema.optionalKey(Schema.Json),
});

export const ToolResult = Schema.Struct({ call: ToolCallId, ...Answer.fields });
export type ToolResult = typeof ToolResult.Type;

export const Resume = Schema.Struct({});

export const RunEnd = Schema.Union([
  Schema.TaggedStruct("Done", {}),
  Schema.TaggedStruct("Interrupted", {}),
  Schema.TaggedStruct("Failed", { error: Schema.String }),
]);
export type RunEnd = typeof RunEnd.Type;

export const LoopEntry = Schema.Union([
  Schema.Struct({ seq: Seq, kind: Schema.Literal("model"), data: SessionModel }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("input"), key: InputId, data: Input }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("run-start"), data: RunStart }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("model-result"), data: ModelResult }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("tool-result"), data: ToolResult }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("resume"), data: Resume }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("run-end"), data: RunEnd }),
]);
export type LoopEntry = typeof LoopEntry.Type;

export const newEntry = {
  model: (model: ModelRef) => ({ kind: "model", key: "model", data: { model } }) as const,
  input: (id: InputId, input: typeof Input.Type) =>
    ({ kind: "input", key: id, data: input }) as const,
  runStart: { kind: "run-start", data: {} },
  modelResult: (result: ModelResult) => ({ kind: "model-result", data: result }) as const,
  toolResult: (result: ToolResult) => ({ kind: "tool-result", data: result }) as const,
  resume: { kind: "resume", data: {} },
  runEnd: (end: RunEnd) => ({ kind: "run-end", data: end }) as const,
} as const;
