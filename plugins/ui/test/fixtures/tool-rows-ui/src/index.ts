import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";

const Api = Plugin.api("acme/tool-rows-ui", {});

export default Plugin.define(Api, {
  defaultEnabled: false,
  requires: [ConversationUiApi, MarkdownUiApi],
  setup: () => Effect.void,
});
