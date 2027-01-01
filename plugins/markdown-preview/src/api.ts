import { Plugin } from "@usepico/kernel-api";
import { FileView } from "@usepico/files-ui/api";
import { EmbedView } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const MarkdownPreviewApi = Plugin.api("pico/markdown-preview", {});

export const previewType = "pico/markdown-preview/page";
export const pictureType = "pico/markdown-preview/picture";

export const MarkdownPreview = UiPlugin.api("pico/markdown-preview", {
  features: [FileView(previewType), EmbedView(pictureType)],
});
