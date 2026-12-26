import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { RelayUiApi } from "./api.ts";

// scripts/release.ts writes ui.js beside this file, for the phone app.
const file = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export const relayUi = Plugin.define(RelayUiApi, {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: RelayUiApi.name, file }]),
      { stage: "extend" },
    ),
});

export default relayUi;
