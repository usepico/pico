import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, FooterView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Berth = FooterView("acme/dock-ui/berth");

const BerthItem = Html.component({
  name: "DockBerth",
  props: Berth.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.span.attr("data-item", "berth").children("berth"),
});

// Puts its own item first and hides Copy.
export default UiPlugin.define(UiPlugin.api("acme/dock-ui", { features: [Berth] }), {
  features: Berth.toLayer(BerthItem),
  hooks: [
    ConversationUi.hooks.footer.on("extend", (items) => [
      { type: ActionName.make("acme/dock-ui/berth") },
      ...items,
    ]),
    ConversationUi.hooks.footer.on("filter", (items) =>
      items.filter(({ type }) => type !== "pico/conversation-ui/copy"),
    ),
  ],
});
