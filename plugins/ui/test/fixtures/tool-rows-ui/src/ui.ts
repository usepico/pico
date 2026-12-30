import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { RowView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const ToolCall = RowView("pico/conversation-ui/tool-call");
const Original = UiPlugin.original(ToolCall);

// Draws each tool call under a mark of its own, and keeps pico's drawing, with the tool views, inside.
const Marked = Html.component({
  name: "MarkedToolCall",
  props: ToolCall.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div
      .attr("data-marked", "")
      .children(
        Original.render(h, { key: "original", props: h.props, fallback: () => h.p("no original") }),
      ),
});

export default UiPlugin.define(UiPlugin.api("acme/tool-rows-ui", {}), {
  replaces: ToolCall.toLayer(Marked),
});
