import * as Schema from "effect/Schema";

export const PagePlugin = Schema.Struct({
  package: Schema.String,
  from: Schema.Literals(["pico", "user"]),
  // Both by their real paths.
  dir: Schema.String,
  ui: Schema.String,
});
export type PagePlugin = typeof PagePlugin.Type;

// What the daemon asks its build child for: a page in <out>/page and the answer in <out>/result.json.
export const Request = Schema.fromJsonString(
  Schema.Struct({
    release: Schema.String,
    version: Schema.String,
    out: Schema.String,
    plugins: Schema.Array(PagePlugin),
  }),
);
export type Request = typeof Request.Type;

const Failed = Schema.Struct({ package: Schema.String, reason: Schema.String });
export type Failed = typeof Failed.Type;

export const Outcome = Schema.fromJsonString(
  Schema.Union([
    Schema.TaggedStruct("Built", { id: Schema.String, failed: Schema.Array(Failed) }),
    Schema.TaggedStruct("NotBuilt", { problem: Schema.String }),
  ]),
);
export type Outcome = typeof Outcome.Type;
