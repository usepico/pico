import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { SessionId } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";
import { Choice, Target } from "./row-menu.ts";
import { Notice, Undo } from "./notice.ts";

export const Where = Schema.Literals(["reuse", "beside"]);

export const TreeMessage = UiSchema.TaggedEnum({
  ClickedSession: { session: SessionId, where: Where },
  ClickedNew: { where: Where },
  ClickedNewWorkspace: { where: Where },
  ClosedNewWorkspace: {},
  CreatedWorkspace: { workspace: WorkspaceId, where: Where },
  Began: { session: Schema.NullOr(SessionId), where: Where },
  ClickedDiscard: { session: SessionId },
  DiscardedDraft: { session: SessionId, restorable: Schema.Boolean },
  ClickedUndo: { undo: Undo },
  TookFocus: {},
  DiscardedChanged: { sessions: Schema.Array(SessionId) },
  OpenedMenu: { target: Schema.NullOr(Target) },
  ClosedMenu: {},
  PickedChoice: { choice: Choice },
  Checked: { session: SessionId, title: Schema.String, running: Schema.Boolean },
  CancelledArchive: {},
  ConfirmedArchive: {},
  Noticed: { notice: Notice },
  ClosedEdit: {},
});
