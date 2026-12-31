import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { SessionId } from "@usepico/transcript/api";
import { Choice, Show } from "./rows.ts";

export const Where = Schema.Literals(["reuse", "beside"]);

export const Message = UiSchema.TaggedEnum({
  Ticked: { now: Schema.Int },
  TypedQuery: { query: Schema.String },
  PickedShow: { show: Show },
  PickedWorkspace: { choice: Choice },
  ClickedRow: { session: SessionId, seq: Schema.NullOr(Schema.Int), where: Where },
  PressedUnarchive: { session: SessionId, title: Schema.String, leaving: Schema.Boolean },
  Unarchived: { session: SessionId },
  FailedUnarchive: { session: SessionId, title: Schema.String, message: Schema.String },
});
