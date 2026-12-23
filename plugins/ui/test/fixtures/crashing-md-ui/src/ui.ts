import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { Markdown } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const CrashingMarkdown = Html.component({
  name: "CrashingMarkdown",
  props: Markdown.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => {
    throw new Error("the markdown did not start");
  },
  update: ($) => $.model,
  view: (h) => h.p("never shown"),
});

export default UiPlugin.define(UiPlugin.api("acme/crashing-md-ui", {}), {
  replaces: Markdown.toLayer(CrashingMarkdown),
});
