import * as Schema from "effect/Schema";

export const ModelRef = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  effort: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "pico/models/ModelRef" });
export type ModelRef = typeof ModelRef.Type;

export const Usage = Schema.Struct({
  input: Schema.Finite,
  output: Schema.Finite,
  cacheRead: Schema.Finite,
  cacheWrite: Schema.Finite,
}).annotate({
  description:
    "Token counts. input excludes cached tokens: cacheRead counts those read from the provider's cache and cacheWrite those written to it, and the three add up to the tokens the request sent. output is the whole output, thinking included. A count the provider did not report is 0.",
});
export type Usage = typeof Usage.Type;

export const addUsage = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
});

export const ModelError = Schema.Union([
  Schema.TaggedStruct("Transient", {
    message: Schema.String,
    after: Schema.optionalKey(Schema.Finite),
  }),
  Schema.TaggedStruct("Overflow", { message: Schema.String }),
  Schema.TaggedStruct("Rejected", {
    message: Schema.String,
    status: Schema.optionalKey(Schema.Finite),
  }),
]);
export type ModelError = typeof ModelError.Type;
