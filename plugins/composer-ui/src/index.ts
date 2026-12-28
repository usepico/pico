import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { ComposerUiApi } from "./api.ts";

export const composerUi = Plugin.define(ComposerUiApi, {
  requires: [UiApi],
  setup: () => Effect.succeed({}),
});

export default composerUi;
