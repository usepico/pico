import * as Schema from "effect/Schema";
import { Outcome } from "./call.ts";
import { ReplyPart } from "./content.ts";
import { EmptyObject } from "./empty-object.ts";
import { ActionName, CallId, InputId, PluginId, Seq, SessionId } from "./ids.ts";
import { ModelError, ModelRef, Usage } from "./model.ts";

export const ModelResult = Schema.Union([
  Schema.TaggedStruct("Reply", {
    model: ModelRef,
    seen: Seq,
    content: Schema.Array(ReplyPart),
    stop: Schema.Literals(["end", "length"]),
    usage: Usage,
    native: Schema.optionalKey(Schema.Json),
  }),
  Schema.TaggedStruct("Error", { model: ModelRef, seen: Seq, error: ModelError }),
]);
export type ModelResult = typeof ModelResult.Type;

export const ActionResult = Schema.Union([
  Schema.TaggedStruct("Direct", { call: CallId, outcome: Outcome }),
  Schema.TaggedStruct("Nested", {
    call: CallId,
    parent: CallId,
    action: ActionName,
    input: Schema.Json,
    outcome: Outcome,
  }),
]);
export type ActionResult = typeof ActionResult.Type;

export const RunEnd = Schema.Union([
  Schema.TaggedStruct("Done", {}),
  Schema.TaggedStruct("Interrupted", {}),
  Schema.TaggedStruct("Failed", { error: Schema.String }),
]);
export type RunEnd = typeof RunEnd.Type;

const entry = <const Kind extends string, Data extends Schema.Top>(kind: Kind, data: Data) =>
  Schema.Struct({
    seq: Seq,
    session: SessionId,
    at: Schema.Finite,
    kind: Schema.Literal(kind),
    data,
  });

export const Entry = Schema.Union([
  entry("input", Schema.Struct({ id: InputId, from: PluginId, text: Schema.String })),
  entry("run-start", EmptyObject),
  entry("model-result", ModelResult),
  entry("action-result", ActionResult),
  entry("resume", EmptyObject),
  entry("run-end", RunEnd),
]);
export type Entry = typeof Entry.Type;
