import * as Effect from "effect/Effect";
import { AutomationApi } from "@usepico/automation/api";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { AutomationUiApi } from "./api.ts";

// scripts/release.ts writes ui.js beside this file, for the phone app.
const file = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export const automationUi = Plugin.define(AutomationUiApi, {
  requires: [UiApi, AutomationApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: AutomationUiApi.name, file }]),
      { stage: "extend" },
    ),
});

export default automationUi;
