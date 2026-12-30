import * as Layer from "effect/Layer";
import { EmbedView } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { imageEmbedType } from "@usepico/images/api";
import { Image, ImagesUi } from "./api.ts";
import { ImageEmbed } from "./ui/embed.ts";
import { ImageView } from "./ui/image.ts";

export default UiPlugin.define(ImagesUi, {
  features: Layer.mergeAll(Image.toLayer(ImageView), EmbedView(imageEmbedType).toLayer(ImageEmbed)),
});
