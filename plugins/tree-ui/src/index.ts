import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";
import { UiApi } from "@usepico/ui/api";
import { TreeUiApi } from "./api.ts";

export const treeUi = Plugin.define(TreeUiApi, {
  requires: [UiApi, MarkdownUiApi],
  setup: () => Effect.succeed({}),
});

export default treeUi;
