import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { FilesUiApi } from "@usepico/files-ui/api";
import { UiApi } from "@usepico/ui/api";
import { HtmlUiApi } from "./api.ts";

export const htmlUi = Plugin.define(HtmlUiApi, {
  requires: [UiApi, FilesUiApi],
  setup: () => Effect.succeed({}),
});

export default htmlUi;
