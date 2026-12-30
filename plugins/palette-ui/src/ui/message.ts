import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { PanelId, Where } from "@usepico/ui/client";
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

const Tabs = Schema.Array(Schema.Struct({ feature: Schema.String, props: Schema.Unknown }));

const Place = Schema.Struct({
  left: Schema.Finite,
  top: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});

export const Why = Schema.Union([
  Schema.TaggedStruct("Search", {}),
  Schema.TaggedStruct("NewTab", { panel: PanelId, tabs: Tabs, at: Place }),
]);

export const Message = UiSchema.TaggedEnum({
  Synced: { search: Schema.Array(Source), newTab: Schema.Array(Source) },
  Opened: {},
  Requested: { panel: PanelId, tabs: Tabs, at: Place },
  Cancelled: {},
  Closed: {},
  Typed: { query: Schema.String },
  Answered: {
    search: Schema.Int,
    answers: Schema.Array(
      Schema.Struct({ type: Schema.String, seq: Schema.Int, answer: Answered }),
    ),
  },
  Waited: {},
  Picked: { type: Schema.String, id: Schema.String },
  Highlighted: {
    value: Schema.NullOr(Schema.String),
    reason: Schema.Literals(["keyboard", "pointer", "none"]),
  },
  PointerMoved: {},
  NoticeEnded: {},
  Ran: {
    opened: Schema.NullOr(Opened),
    problem: Schema.NullOr(Schema.String),
    into: Schema.NullOr(PanelId),
  },
});
