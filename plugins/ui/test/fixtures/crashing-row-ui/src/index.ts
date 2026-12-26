import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { ConversationUiApi } from "@usepico/conversation-ui/api";

const Api = Plugin.api("acme/crashing-row-ui", {});

export default Plugin.define(Api, {
  defaultEnabled: false,
  requires: [ConversationUiApi],
  setup: () => Effect.void,
});
