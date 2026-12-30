import { Plugin } from "@usepico/kernel-api";
import { PaletteSource } from "@usepico/palette-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const HistoryUiApi = Plugin.api("pico/history-ui", {});

export const messagesType = "pico/history-ui/messages";

export const HistoryUi = UiPlugin.api("pico/history-ui", {
  features: [PaletteSource(messagesType)],
});
