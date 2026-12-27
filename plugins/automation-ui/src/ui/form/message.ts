import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import type * as Html from "effect/ui/html/Html";

export const Drafts = Schema.Record(
  Schema.String,
  Schema.NullOr(Schema.Union([Schema.String, Schema.Boolean])),
);

export const Message = UiSchema.TaggedEnum({
  Edited: {
    name: Schema.String,
    draft: Schema.NullOr(Schema.Union([Schema.String, Schema.Boolean])),
  },
  Moved: { name: Schema.String, option: Schema.String },
  Submitted: {},
  Cancelled: {},
  Identified: { id: Schema.String, payload: Schema.Json },
  Started: { id: Schema.String },
  Expired: {},
  Refused: { field: Schema.NullOr(Schema.String), text: Schema.String },
  Failed: { text: Schema.String },
});

export const Events = UiSchema.TaggedEnum({
  Started: { execution: Schema.String },
  Closed: {},
});

export type H = Html.H<typeof Message.Type>;
