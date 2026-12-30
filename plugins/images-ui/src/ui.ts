import * as Layer from "effect/Layer";
import { imageEmbedType } from "@usepico/images/api";
import { EmbedView } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { Image, ImagesUi } from "./api.ts";
import { ImageEmbed } from "./ui/embed.ts";
import { ImageView } from "./ui/image.ts";

export default UiPlugin.define(ImagesUi, {
  // The window gives ImageEmbed the Image it draws with when it renders, so no layer here builds on the other.
  // @effect-diagnostics-next-line layerMergeAllWithDependencies:off
  features: Layer.mergeAll(Image.toLayer(ImageView), EmbedView(imageEmbedType).toLayer(ImageEmbed)),
});
