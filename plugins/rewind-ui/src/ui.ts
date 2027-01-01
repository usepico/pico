import * as Layer from "effect/Layer";
import { ComposerUi } from "@usepico/composer-ui/api";
import { ConversationUi } from "@usepico/conversation-ui/api";
import { ActionName } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";
import { editingType, editType, RewindUi } from "./api.ts";
import { editLast } from "./ui/command.ts";
import { editItem } from "./ui/edit.ts";
import { editingPanel } from "./ui/editing.ts";
import { hideRewound } from "./ui/rows.ts";

export default UiPlugin.define(RewindUi, {
  features: Layer.merge(editItem, editingPanel),
  commands: [editLast],
  hooks: [
    ConversationUi.hooks.rows.on("filter", hideRewound),
    ConversationUi.hooks.footer.on("extend", (items) => [
      ...items,
      { type: ActionName.make(editType), under: "message" },
    ]),
    ComposerUi.hooks.panels.on("extend", (panels) => [
      ...panels,
      { type: ActionName.make(editingType) },
    ]),
  ],
});
