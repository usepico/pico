// Compiled by `bun run typecheck` and never run.
import type * as Layer from "effect/Layer";
import type { FileViewOf } from "@usepico/files-ui/api";
import type { EmbedViewOf } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { MarkdownPreview, type pictureType, type previewType } from "@usepico/markdown-preview/api";

declare const features: Layer.Layer<
  FileViewOf<typeof previewType> | EmbedViewOf<typeof pictureType>
>;

export const providesEveryFeature = UiPlugin.define(MarkdownPreview, {
  features,
});
