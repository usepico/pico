import { MarkdownUi } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("acme/broken-md-ui", {}), {
  hooks: [
    MarkdownUi.hooks.blocks.on("filter", () => {
      throw new Error("the chart index is gone");
    }),
  ],
});
