import { EmbedView } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { pageEmbedType } from "./api.ts";
import { PageEmbed } from "./ui/page.ts";

export const HtmlUi = UiPlugin.api("pico/html", { features: [EmbedView(pageEmbedType)] });

export default UiPlugin.define(HtmlUi, {
  features: EmbedView(pageEmbedType).toLayer(PageEmbed),
});
