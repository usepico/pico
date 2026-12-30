import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, ToolView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { EditUi, editViewType } from "./api.ts";
import { EditView } from "./ui/edit.ts";

export default UiPlugin.define(EditUi, {
  features: ToolView(editViewType).toLayer(EditView),
  hooks: [
    ConversationUi.hooks.tools.on("init", (tools) => [
      ...tools,
      { tool: "edit", type: ActionName.make(editViewType) },
    ]),
  ],
});
