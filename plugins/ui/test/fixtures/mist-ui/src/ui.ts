import { ActionName } from "@usepico/kernel-api";
import { ConversationUi } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

// Two handlers that are skipped: one throws, and one adds an item of another plugin's name.
export default UiPlugin.define(UiPlugin.api("acme/mist-ui", {}), {
  hooks: [
    ConversationUi.hooks.footer.on("extend", () => {
      throw new Error("the mist handler failed");
    }),
    ConversationUi.hooks.footer.on("extend", (items) => [
      ...items,
      { type: ActionName.make("acme/tide-ui/level") },
    ]),
  ],
});
