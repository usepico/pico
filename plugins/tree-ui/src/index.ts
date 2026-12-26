import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { TreeUiApi } from "./api.ts";

// scripts/release.ts writes ui.js beside this file, for the phone app.
const file = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export const treeUi = Plugin.define(TreeUiApi, {
  requires: [UiApi, MarkdownUiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: TreeUiApi.name, file }]),
      { stage: "extend" },
    ),
});

export default treeUi;
