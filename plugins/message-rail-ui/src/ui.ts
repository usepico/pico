import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, SideView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { MessageRailUi, railType } from "./api.ts";
import { Rail } from "./ui/rail.ts";

export default UiPlugin.define(MessageRailUi, {
  features: SideView(railType).toLayer(Rail),
  hooks: [
    ConversationUi.hooks.sides.on("extend", (items) => [
      ...items,
      { type: ActionName.make(railType), side: "right" },
    ]),
  ],
});
