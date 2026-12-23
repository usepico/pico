import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import { Markdown, MarkdownUi } from "./api.ts";
import { blockViews } from "./ui/blocks.ts";
import { MarkdownView } from "./ui/markdown.ts";

export default UiPlugin.define(MarkdownUi, {
  features: Layer.mergeAll(Markdown.toLayer(MarkdownView), ...blockViews),
});
