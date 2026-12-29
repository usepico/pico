import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { FilesUiApi } from "@usepico/files-ui/api";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";
import { UiApi } from "@usepico/ui/api";
import { MarkdownPreviewApi } from "./api.ts";

export const markdownPreview = Plugin.define(MarkdownPreviewApi, {
  requires: [UiApi, FilesUiApi, MarkdownUiApi],
  setup: () => Effect.succeed({}),
});

export default markdownPreview;
