import * as Effect from "effect/Effect";
import { AutomationApi } from "@usepico/automation/api";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { AutomationUiApi } from "./api.ts";

export const automationUi = Plugin.define(AutomationUiApi, {
  requires: [UiApi, AutomationApi],
  setup: () => Effect.succeed({}),
});

export default automationUi;
