import * as Effect from "effect/Effect";
import { ImagesApi } from "@usepico/images/api";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { ImagesUiApi } from "./api.ts";

// scripts/release.ts writes ui.js beside this file, for the phone app.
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
