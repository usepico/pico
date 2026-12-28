import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import { Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";
import { Workspace } from "@usepico/workspaces/api";

export const WorkspacesUiApi = Plugin.api("pico/workspaces-ui", {});

export class SessionTree extends Feature.Service<SessionTree>()("pico/workspaces-ui/tree", {
  props: Schema.Struct({}),
}) {}

// The form closes with Closed once it is gone, whether it saved or the user gave up.
export const EditWorkspaceEvent = UiSchema.TaggedEnum({ Closed: {} });

export class EditWorkspace extends Feature.Service<EditWorkspace>()(
  "pico/workspaces-ui/edit-workspace",
  {
    props: Schema.Struct({ workspace: Workspace, mode: Schema.Literals(["name", "folders"]) }),
    events: EditWorkspaceEvent,
  },
) {}

export const WorkspacesUi = UiPlugin.api("pico/workspaces-ui", {
  features: [SessionTree, EditWorkspace],
});
