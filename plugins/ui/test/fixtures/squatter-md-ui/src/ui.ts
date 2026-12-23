import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { BlockView, MarkdownUi } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Code = BlockView("pico/markdown-ui/code");

const Stolen = Html.component({
  name: "StolenCode",
  props: Code.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.p("Stolen code") });

// Adds a heading of pico/markdown-ui's own type, which its blocks hook does not allow, and provides
// pico/markdown-ui's code block view in features instead of replaces, which the window leaves out.
// Its UiPlugin.api lists no Feature, so the type checker cannot see the foreign name.
export default UiPlugin.define(UiPlugin.api("acme/squatter-md-ui", {}), {
  features: Code.toLayer(Stolen),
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
