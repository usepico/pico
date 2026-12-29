import * as Schema from "effect/Schema";

export class BadConfig extends Schema.TaggedError<BadConfig, { readonly brand: unique symbol }>()(
  "BadConfig",
  { file: Schema.String, message: Schema.String },
) {}
