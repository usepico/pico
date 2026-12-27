import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ModelsApi } from "@usepico/models/api";
import { UiApi } from "@usepico/ui/api";
import { ModelsUiApi } from "./api.ts";

export const modelsUi = Plugin.define(ModelsUiApi, {
  requires: [UiApi, ModelsApi, LoopApi],
  setup: () => Effect.succeed({}),
});

export default modelsUi;
