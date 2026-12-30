import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { SessionId } from "@usepico/transcript/api";
import { Focus } from "../../fold.ts";
import { Order } from "../../hold.ts";
import { Choice, Target } from "./menu-choice.ts";
import { Notice, Undo } from "../notice.ts";

export const Where = Schema.Literals(["reuse", "beside"]);

export const TreeMessage = UiSchema.TaggedEnum({
  ClickedSession: { session: SessionId, where: Where },
  ClickedNew: { where: Where },
  Began: { session: SessionId, where: Where },
  ClickedDiscard: { session: SessionId },
  DiscardedDraft: { session: SessionId, restorable: Schema.Boolean },
  ClickedArchive: { session: SessionId },
  Hovered: { over: Schema.Boolean },
  ClickedUndo: { undo: Undo },
  TookFocus: {},
  GroupsChanged: {
    groups: Order,
    drafts: Schema.Array(Schema.Struct({ session: SessionId, group: Schema.String })),
  },
  DraftsRead: { drafts: Schema.Array(SessionId) },
  CurrentChanged: {},
  ClickedHeading: { group: Schema.String },
  ClickedMore: { group: Schema.String },
  Focused: { focus: Schema.NullOr(Focus) },
  Asking: { asking: Schema.NullOr(Schema.Struct({ count: Schema.Finite, up: Schema.Boolean })) },
  DiscardedChanged: { sessions: Schema.Array(SessionId) },
  OpenedMenu: { target: Schema.NullOr(Target) },
  ClosedMenu: {},
  PickedChoice: { choice: Choice },
  Checked: { session: SessionId, title: Schema.String, running: Schema.Boolean },
  CancelledArchive: {},
  ConfirmedArchive: {},
  Noticed: { notice: Notice },
  CheckedFocus: { free: Schema.Boolean },
  ClosedEdit: {},
});
