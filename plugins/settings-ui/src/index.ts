import * as Effect from "effect/Effect";
import { DaemonApi } from "@usepico/daemon/api";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { SettingsApi } from "@usepico/settings/api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { SettingsUiApi } from "./api.ts";

// scripts/release.ts writes ui.js beside this file, for the phone app.
const file = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export const settingsUi = Plugin.define(SettingsUiApi, {
  requires: [UiApi, SettingsApi, DaemonApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: SettingsUiApi.name, file }]),
      { stage: "extend" },
    ),
});

export default settingsUi;
