import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Plugin } from "@usepico/kernel-api";
import { PaletteSource } from "@usepico/palette-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const HistoryUiApi = Plugin.api("pico/history-ui", {});

export const messagesType = "pico/history-ui/messages";

export class HistoryPage extends Feature.Service<HistoryPage>()("pico/history-ui/history", {
  props: Schema.Struct({}),
}) {}

export const HistoryUi = UiPlugin.api("pico/history-ui", {
  features: [PaletteSource(messagesType), HistoryPage],
});
