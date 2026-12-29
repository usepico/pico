import { ConversationUi } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

// Drops every footer item.
export default UiPlugin.define(UiPlugin.api("acme/empty-ui", {}), {
  hooks: [ConversationUi.hooks.footer.on("filter", () => [])],
});
