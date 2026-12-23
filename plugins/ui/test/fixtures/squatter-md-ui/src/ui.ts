import { ActionName } from "@usepico/kernel-api";
import { MarkdownUi } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

// Adds a heading of pico/markdown-ui's own type, which its blocks hook does not allow.
export default UiPlugin.define(UiPlugin.api("acme/squatter-md-ui", {}), {
  hooks: [
    MarkdownUi.hooks.blocks.on("extend", (blocks) => [
      ...blocks,
      {
        key: "squat",
        type: ActionName.make("pico/markdown-ui/heading"),
        data: { level: 1, children: [{ kind: "text", text: "not from the model" }] },
      },
    ]),
  ],
});
