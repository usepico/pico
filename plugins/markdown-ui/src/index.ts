import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { MarkdownUiApi } from "./api.ts";

export const markdownUi = Plugin.define(MarkdownUiApi, {
  requires: [UiApi],
  setup: () => Effect.succeed({}),
});

export default markdownUi;
