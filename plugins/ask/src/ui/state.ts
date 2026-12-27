import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { Answer, OpenAsk } from "../api.ts";
import { Stored } from "./stored.ts";

export const Message = UiSchema.TaggedEnum({
  Opened: { ask: Schema.NullOr(OpenAsk), stored: Schema.NullOr(Stored) },
  Probed: { field: Schema.Boolean, inside: Schema.Boolean },
  Picked: { label: Schema.String },
  Typed: { text: Schema.String },
  Pressed: {},
  Went: { page: Schema.Int },
  Closed: {},
  Reopened: {},
  Refused: { message: Schema.String },
  Delivered: {},
});

export const Model = Schema.Struct({
  ask: Schema.NullOr(OpenAsk),
  answers: Schema.Array(Answer),
  // The index of the question shown, or the number of questions for the review.
  page: Schema.Int,
  closed: Schema.Boolean,
  // Whether the card takes the message field's place, as the composer last heard; null until it
  // has told, which every card does once, since the composer may still count an earlier card.
  taking: Schema.NullOr(Schema.Boolean),
  // Whether the card waits for the probe of the focus before it tells the composer.
  probing: Schema.Boolean,
  sending: Schema.Boolean,
  problem: Schema.NullOr(Schema.String),
});
export type Model = typeof Model.Type;

export const wantsPlace = ({ ask, closed }: Model) => ask !== null && !closed;
