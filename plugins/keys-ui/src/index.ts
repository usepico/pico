import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { KeysUiApi } from "./api.ts";

export const keysUi = Plugin.define(KeysUiApi, {
  requires: [UiApi],
  setup: () => Effect.succeed({}),
});

export default keysUi;
