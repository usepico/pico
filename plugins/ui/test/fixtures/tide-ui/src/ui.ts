import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, FooterView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Tide = FooterView("acme/tide-ui/level");

const Level = Html.component({
  name: "TideLevel",
  props: Tide.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.span
      .attr("data-item", "tide")
      .children(`tide ${h.props.seq} ${h.props.text.length} ${h.props.at}`),
});

// An item after the ones that are there, with what its view is given.
export default UiPlugin.define(UiPlugin.api("acme/tide-ui", { features: [Tide] }), {
  features: Tide.toLayer(Level),
  hooks: [
    ConversationUi.hooks.footer.on("extend", (items) => [
      ...items,
      { type: ActionName.make("acme/tide-ui/level") },
    ]),
  ],
});
