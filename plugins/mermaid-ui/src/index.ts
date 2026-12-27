import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";
import { UiApi } from "@usepico/ui/api";
import { MermaidUiApi } from "./api.ts";

export const mermaidUi = Plugin.define(MermaidUiApi, {
  requires: [UiApi, MarkdownUiApi],
  setup: () => Effect.succeed({}),
});

export default mermaidUi;
