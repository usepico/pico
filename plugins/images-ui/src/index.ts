import * as Effect from "effect/Effect";
import { ImagesApi } from "@usepico/images/api";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { ImagesUiApi } from "./api.ts";

// The build writes dist/ui.js beside dist/index.js, which this module is bundled into.
const file = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export const imagesUi = Plugin.define(ImagesUiApi, {
  requires: [UiApi, ImagesApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: ImagesUiApi.name, file }]),
      { stage: "extend" },
    ),
});

export default imagesUi;
