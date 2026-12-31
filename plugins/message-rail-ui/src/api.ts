import { Plugin } from "@usepico/kernel-api";
import { SideView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const MessageRailUiApi = Plugin.api("pico/message-rail-ui", {});

export const railType = "pico/message-rail-ui/rail";

export const MessageRailUi = UiPlugin.api("pico/message-rail-ui", {
  features: [SideView(railType)],
});
