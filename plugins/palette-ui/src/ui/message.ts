import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { Where } from "@usepico/ui/client";
import { Source } from "../api.ts";
import { Row } from "./search.ts";

const Opened = Schema.Struct({
  feature: Schema.String,
  props: Schema.Unknown,
  where: Where,
  from: Schema.optionalKey(Schema.Struct({ feature: Schema.String, props: Schema.Unknown })),
});

export const Answered = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("Rows"), rows: Schema.Array(Row) }),
  Schema.Struct({ _tag: Schema.Literal("Failed"), text: Schema.String }),
]);

export const Message = UiSchema.TaggedEnum({
  Synced: { sources: Schema.Array(Source) },
  Opened: {},
  Cancelled: {},
  Closed: {},
  Typed: { query: Schema.String },
  Answered: { query: Schema.String, type: Schema.String, answer: Answered },
  Waited: { query: Schema.String },
  Picked: { type: Schema.String, id: Schema.String },
  Ran: { opened: Schema.NullOr(Opened), problem: Schema.NullOr(Schema.String) },
});
