import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { ComposerUiApi } from "./api.ts";

// The build writes dist/ui.js beside dist/index.js, which this module is bundled into.
const file = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export const composerUi = Plugin.define(ComposerUiApi, {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: ComposerUiApi.name, file }]),
      { stage: "extend" },
    ),
});

export default composerUi;
