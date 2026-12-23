import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { MermaidUiApi } from "./api.ts";

// The build writes dist/ui.js beside dist/index.js, which this module is bundled into.
const file = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export const mermaidUi = Plugin.define(MermaidUiApi, {
  requires: [UiApi, MarkdownUiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.bundles,
      (bundles) => Effect.succeed([...bundles, { plugin: MermaidUiApi.name, file }]),
      { stage: "extend" },
    ),
});

export default mermaidUi;
