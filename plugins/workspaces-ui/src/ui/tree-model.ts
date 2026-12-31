import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { SessionId } from "@usepico/transcript/api";
import { Workspace, WorkspaceId } from "@usepico/workspaces/api";
import { Focus } from "../fold.ts";
import { Held, Order } from "../hold.ts";
import { Notice, Undo } from "./notice.ts";

export const Target = Schema.Union([
  Schema.TaggedStruct("Session", { id: SessionId }),
  Schema.TaggedStruct("Draft", { id: SessionId }),
  Schema.TaggedStruct("Workspace", { id: WorkspaceId }),
]);
export type Target = typeof Target.Type;

export const Choice = Schema.Literals([
  "pin",
  "unpin",
  "open",
  "copy",
  "archive",
  "rename",
  "folder",
]);
export type Choice = typeof Choice.Type;

export const Where = Schema.Literals(["reuse", "beside"]);

export const TreeMessage = UiSchema.TaggedEnum({
  ClickedSession: { session: SessionId, where: Where },
  ClickedNew: { where: Where },
  ClickedPage: { feature: Schema.String, props: Schema.Unknown, where: Where },
  Began: { session: SessionId, where: Where },
  ClickedDiscard: { session: SessionId },
  DiscardedDraft: { session: SessionId, restorable: Schema.Boolean },
  ClickedArchive: { session: SessionId },
  ClickedUnpin: { session: SessionId },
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

// restored is the draft an Undo here brought back, until its row took the focus. The menu keeps its target while
// it closes, as its entries stay drawn until then, and whether the target was pinned when it opened, which its
// entry follows. confirming is the running session whose archiving waits
// for the user.
export const TreeModel = Schema.Struct({
  notice: Schema.NullOr(Notice),
  restored: Schema.NullOr(SessionId),
  menu: Schema.Struct({
    open: Schema.Boolean,
    target: Schema.NullOr(Target),
    pinned: Schema.Boolean,
  }),
  editing: Schema.NullOr(
    Schema.Struct({ workspace: Workspace, mode: Schema.Literals(["name", "folders"]) }),
  ),
  confirming: Schema.NullOr(Schema.Struct({ session: SessionId, title: Schema.String })),
  held: Schema.NullOr(Held),
  focus: Schema.NullOr(Focus),
  asking: Schema.NullOr(Schema.Struct({ count: Schema.Finite, up: Schema.Boolean })),
  draftsSeen: Schema.NullOr(Schema.Array(SessionId)),
});

export const initial: typeof TreeModel.Type = {
  notice: null,
  restored: null,
  menu: { open: false, target: null, pinned: false },
  editing: null,
  confirming: null,
  held: null,
  focus: null,
  asking: null,
  draftsSeen: null,
};
