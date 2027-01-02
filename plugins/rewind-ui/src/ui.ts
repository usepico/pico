import * as Layer from "effect/Layer";
import { ConversationUi } from "@usepico/conversation-ui/api";
import { ActionName } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";
import { editType, pagerType, RewindUi } from "./api.ts";
import { editLast } from "./ui/command.ts";
import { editItem } from "./ui/edit.ts";
import { pagerItem } from "./ui/pager.ts";

export default UiPlugin.define(RewindUi, {
  features: Layer.merge(editItem, pagerItem),
  commands: [editLast],
  hooks: [
    ConversationUi.hooks.footer.on("extend", (items) => [
      ...items,
      { type: ActionName.make(editType), under: "message" },
      { type: ActionName.make(pagerType), under: "pager" },
    ]),
  ],
});
