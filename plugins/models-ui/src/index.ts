import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ModelsApi } from "@usepico/models/api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { ModelsUiApi } from "./api.ts";

// scripts/release.ts writes ui.js beside this file, for the phone app.
const file = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export const modelsUi = Plugin.define(ModelsUiApi, {
  requires: [UiApi, ModelsApi, LoopApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: ModelsUiApi.name, file }]),
      { stage: "extend" },
    ),
});

export default modelsUi;
