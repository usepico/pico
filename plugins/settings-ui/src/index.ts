import * as Effect from "effect/Effect";
import { DaemonApi } from "@usepico/daemon/api";
import { Plugin } from "@usepico/kernel-api";
import { SettingsApi } from "@usepico/settings/api";
import { UiApi } from "@usepico/ui/api";
import { SettingsUiApi } from "./api.ts";

export const settingsUi = Plugin.define(SettingsUiApi, {
  requires: [UiApi, SettingsApi, DaemonApi],
  setup: () => Effect.succeed({}),
});

export default settingsUi;
