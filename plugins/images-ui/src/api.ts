import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { ImageRef, imageEmbedType } from "@usepico/images/api";
import { Plugin } from "@usepico/kernel-api";
import { EmbedView } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const ImagesUiApi = Plugin.api("pico/images-ui", {});

export class Image extends Feature.Service<Image>()("pico/images-ui/image", {
  props: Schema.Struct({ image: ImageRef, alt: Schema.String }),
}) {}

export const ImagesUi = UiPlugin.api("pico/images-ui", {
  features: [Image, EmbedView(imageEmbedType)],
});
