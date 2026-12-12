import * as Schema from "effect/Schema";

// The names Anthropic, OpenAI and the other providers pi-ai reaches all accept; Google's must
// start with a letter or _.
export const ToolName = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/u, {
    expected: "a tool name of 1 to 64 letters, digits, _ or -, starting with a letter or _",
  }),
).pipe(Schema.brand("ToolName"));
export type ToolName = typeof ToolName.Type;

export const Tool = Schema.Struct({
  name: ToolName,
  description: Schema.String,
  input: Schema.Record(Schema.String, Schema.Json),
});
export type Tool = typeof Tool.Type;
