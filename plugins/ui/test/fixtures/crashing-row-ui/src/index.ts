import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";

const Api = Plugin.api("acme/crashing-row-ui", {});

const bundle = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export default Plugin.define(Api, {
  defaultEnabled: false,
  requires: [ConversationUiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: Api.name, file: bundle }]),
      { stage: "extend" },
    ),
});
