import * as Schema from "effect/Schema";
import type * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";

export const Message = UiSchema.TaggedEnum({
  PressedAdd: { scan: Schema.Boolean },
  PressedShow: { hostId: Schema.String, name: Schema.String },
  PressedClose: {},
  PressedRename: { hostId: Schema.String, name: Schema.String },
  TypedName: { text: Schema.String },
  SubmittedRename: {},
  CancelledRename: {},
  Renamed: {},
  FailedRename: { problem: Schema.String },
  PressedRemove: { hostId: Schema.String, name: Schema.String },
  PressedUndo: { name: Schema.String },
  PressedReadAgain: {},
  PressedStartOver: {},
  Declined: {},
  Succeeded: {},
  Failed: { problem: Schema.String },
});

export type H = Html.H<typeof Message.Type>;

export const problemOf = (h: H, problem: string | null) =>
  problem === null
    ? undefined
    : h.p.key("problem").class("pico-problem").attr("role", "alert").children(problem);

// The name that a screen reader says, when several buttons on the screen show the same words.
export const button = (
  h: H,
  label: string,
  message: typeof Message.Type,
  key: string,
  {
    named,
    look = "quiet",
  }: { readonly named?: string; readonly look?: "quiet" | "filled" | "main" } = {},
) =>
  h.button
    .key(key)
    .attr("type", "button")
    .class(`pico-button pico-${look}`)
    .attr("aria-label", named ?? label)
    .on("click", message)
    .children(label);
