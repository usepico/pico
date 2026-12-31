import { ConversationUi, footerTypes } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

// Drops the time item before the handlers of later plugins run.
export default UiPlugin.define(UiPlugin.api("acme/lull-ui", {}), {
  hooks: [
    ConversationUi.hooks.footer.on("extend", (items) =>
      items.filter(({ type }) => type !== footerTypes.time),
    ),
  ],
});
