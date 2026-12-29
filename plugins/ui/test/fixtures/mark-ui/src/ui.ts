import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, FooterView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Mark = FooterView("acme/mark-ui/mark");

const MarkItem = Html.component({
  name: "MarkItem",
  props: Mark.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.button.attrs({ type: "button", "aria-label": "Mark", style: "width: 28px; height: 28px" }),
});

// The only item of the footer: a labelled button with no children.
export default UiPlugin.define(UiPlugin.api("acme/mark-ui", { features: [Mark] }), {
  features: Mark.toLayer(MarkItem),
  hooks: [
    ConversationUi.hooks.footer.on("extend", (items) => [
      ...items,
      { type: ActionName.make("acme/mark-ui/mark") },
    ]),
    ConversationUi.hooks.footer.on("filter", (items) =>
      items.filter(({ type }) => type === "acme/mark-ui/mark"),
    ),
  ],
});
