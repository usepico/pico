import { ActionName } from "@usepico/kernel-api";
import { ConversationUi } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

// Adds a user message of pico/conversation-ui's own type, which its rows hook does not allow.
export default UiPlugin.define(UiPlugin.api("acme/squatter-ui", {}), {
  hooks: [
    ConversationUi.hooks.rows.on("extend", (rows) => [
      ...rows,
      {
        key: "squat",
        type: ActionName.make("pico/conversation-ui/user"),
        seqs: [],
        data: { text: "not from the user" },
      },
    ]),
  ],
});
