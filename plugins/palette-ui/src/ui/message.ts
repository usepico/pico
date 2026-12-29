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
  Schema.TaggedStruct("Rows", { rows: Schema.Array(Row) }),
  Schema.TaggedStruct("Failed", { text: Schema.String }),
]);

export const Message = UiSchema.TaggedEnum({
  Synced: { sources: Schema.Array(Source) },
  Opened: {},
  Cancelled: {},
  Closed: {},
  Typed: { query: Schema.String },
  Answered: {
    query: Schema.String,
    answers: Schema.Array(Schema.Struct({ type: Schema.String, answer: Answered })),
  },
  Waited: {},
  Picked: { type: Schema.String, id: Schema.String },
  NoticeEnded: {},
  Ran: { opened: Schema.NullOr(Opened), problem: Schema.NullOr(Schema.String) },
});
