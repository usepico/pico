import * as Schema from "effect/Schema";
import { SessionId } from "@usepico/transcript/api";
import { Workspace } from "@usepico/workspaces/api";
import { Focus } from "../../fold.ts";
import { Held } from "../../hold.ts";
import { Target } from "./menu-choice.ts";
import { Notice } from "../notice.ts";

// restored is the draft an Undo here brought back, until its row took the focus. The menu keeps its target while
// it closes, as its entries stay drawn until then. confirming is the running session whose archiving waits
// for the user.
export const TreeModel = Schema.Struct({
  notice: Schema.NullOr(Notice),
  restored: Schema.NullOr(SessionId),
  menu: Schema.Struct({ open: Schema.Boolean, target: Schema.NullOr(Target) }),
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
  menu: { open: false, target: null },
  editing: null,
  confirming: null,
  held: null,
  focus: null,
  asking: null,
  draftsSeen: null,
};
