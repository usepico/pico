import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { WorkspacesUiApi } from "./api.ts";

export const workspacesUi = Plugin.define(WorkspacesUiApi, {
  requires: [UiApi],
  setup: () => Effect.succeed({}),
});

export default workspacesUi;
