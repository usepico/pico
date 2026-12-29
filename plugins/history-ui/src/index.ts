import * as Effect from "effect/Effect";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { HistoryApi } from "@usepico/history/api";
import { Plugin } from "@usepico/kernel-api";
import { PaletteUiApi } from "@usepico/palette-ui/api";
import { HistoryUiApi } from "./api.ts";

export const historyUi = Plugin.define(HistoryUiApi, {
  requires: [HistoryApi, ConversationUiApi, PaletteUiApi],
  setup: () => Effect.succeed({}),
});

export default historyUi;
