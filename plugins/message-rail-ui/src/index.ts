import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { UiApi } from "@usepico/ui/api";
import { MessageRailUiApi } from "./api.ts";

export const messageRailUi = Plugin.define(MessageRailUiApi, {
  requires: [UiApi, ConversationUiApi],
  setup: () => Effect.succeed({}),
});

export default messageRailUi;
