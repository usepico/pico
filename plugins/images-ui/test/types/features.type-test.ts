// Compiled by `bun run typecheck` and never run.
import type * as Layer from "effect/Layer";
import type { imageEmbedType } from "@usepico/images/api";
import type { EmbedViewOf } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { Image, ImagesUi } from "@usepico/images-ui/api";

declare const features: Layer.Layer<Image | EmbedViewOf<typeof imageEmbedType>>;

export const providesEveryFeature = UiPlugin.define(ImagesUi, {
  features,
});
