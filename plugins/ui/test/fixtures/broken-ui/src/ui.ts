import { ConversationUi } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("acme/broken-ui", {}), {
  hooks: [
    ConversationUi.hooks.rows.on("filter", () => {
      throw new Error("the notes index is gone");
    }),
  ],
});
