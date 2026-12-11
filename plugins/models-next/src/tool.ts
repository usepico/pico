import * as Schema from "effect/Schema";

// The names Anthropic, OpenAI and the other providers pi-ai reaches all accept.
export const ToolName = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z0-9_-]{1,64}$/u, {
    expected: "a tool name of 1 to 64 letters, digits, _ or -",
  }),
).pipe(Schema.brand("ToolName"));
export type ToolName = typeof ToolName.Type;

export const Tool = Schema.Struct({
  name: ToolName,
  description: Schema.String,
  input: Schema.Record(Schema.String, Schema.Json),
});
export type Tool = typeof Tool.Type;
