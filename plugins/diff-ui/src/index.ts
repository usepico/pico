import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { FilesUiApi } from "@usepico/files-ui/api";
import { UiApi } from "@usepico/ui/api";
import { DiffUiApi } from "./api.ts";

export const diffUi = Plugin.define(DiffUiApi, {
  requires: [UiApi, FilesUiApi],
  setup: () => Effect.succeed({}),
});

export default diffUi;
