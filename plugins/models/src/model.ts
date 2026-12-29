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
  cost: Schema.optionalKey(Schema.Finite),
}).annotate({
  description:
    "Token counts and the estimated cost of the request. input excludes cached tokens: cacheRead counts those read from the provider's cache and cacheWrite those written to it, and the three add up to the tokens the request sent. output is the whole output, thinking included. A count the provider did not report is 0. cost is the estimated price of the request in US dollars, priced from list prices when the request was made, or the charge the provider reported with the reply: an estimate, not a bill, and a later price change does not alter it. It is absent when the price is unknown, which pico cannot tell from a free model, and on replies stored before pico recorded it. Tokens of a kind the list has no price for add nothing to it.",
});
export type Usage = typeof Usage.Type;

export const addUsage = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  ...(a.cost !== undefined && b.cost !== undefined ? { cost: a.cost + b.cost } : {}),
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
