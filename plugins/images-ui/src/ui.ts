import { UiPlugin } from "@usepico/ui/client";
import { Image, ImagesUi } from "./api.ts";
import { ImageView } from "./ui/image.ts";

export default UiPlugin.define(ImagesUi, { features: Image.toLayer(ImageView) });
