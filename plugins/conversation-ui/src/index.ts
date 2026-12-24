import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { ConversationUiApi } from "./api.ts";
import { details, gone, outline } from "./entries.ts";

// The build writes dist/ui.js beside dist/index.js, which this module is bundled into.
const file = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export const conversationUi = Plugin.define(ConversationUiApi, {
  requires: [TranscriptApi, UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: ConversationUiApi.name, file }]),
      { stage: "extend" },
    ).pipe(
      Effect.as({ outline: { run: outline }, details: { run: details }, gone: { run: gone } }),
    ),
});

export default conversationUi;
