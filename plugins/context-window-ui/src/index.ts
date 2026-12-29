import * as Effect from "effect/Effect";
import { CompactionApi } from "@usepico/compaction/api";
import { ComposerUiApi } from "@usepico/composer-ui/api";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { ContextWindowUiApi } from "./api.ts";

export const contextWindowUi = Plugin.define(ContextWindowUiApi, {
  requires: [UiApi, ComposerUiApi, CompactionApi],
  setup: () => Effect.succeed({}),
});

export default contextWindowUi;
