import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { UiApi } from "@usepico/ui/api";
import { ConversationUiApi } from "./api.ts";
import { details, gone, outline } from "./entries.ts";

export const conversationUi = Plugin.define(ConversationUiApi, {
  requires: [TranscriptApi, UiApi],
  setup: () =>
    Effect.succeed({ outline: { run: outline }, details: { run: details }, gone: { run: gone } }),
});

export default conversationUi;
