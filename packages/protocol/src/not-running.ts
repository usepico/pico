import * as Schema from "effect/Schema";

export class NotRunning extends Schema.TaggedError<NotRunning, { readonly brand: unique symbol }>()(
  "NotRunning",
  { message: Schema.String },
) {}
