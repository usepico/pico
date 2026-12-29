import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, FooterView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Panel = FooterView("acme/panel-ui/panel");

const Message = UiSchema.TaggedEnum({ Toggled: {} });

const PanelItem = Html.component({
  name: "PanelItem",
  props: Panel.props,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ open: false }),
  update: { Toggled: ($) => $.evolve({ open: !$.model.open }) },
  view: (h, { open }) =>
    h.span.attrs({ "data-item": "panel", style: "position: relative" }).children(
      h.button
        .attrs({
          type: "button",
          "aria-label": "Panel",
          "aria-expanded": open ? "true" : "false",
          style: "width: 28px; height: 28px",
        })
        .on("click", Message.Toggled()),
      open &&
        h.div.attrs({
          "data-panel": "",
          style:
            "position: absolute; z-index: 10; top: 100%; left: 0; width: 160px; height: 400px; background: red",
        }),
    ),
});

// The only item of the footer: a button with no children, and a panel that lies over the rows below.
export default UiPlugin.define(UiPlugin.api("acme/panel-ui", { features: [Panel] }), {
  features: Panel.toLayer(PanelItem),
  hooks: [
    ConversationUi.hooks.footer.on("extend", (items) => [
      ...items,
      { type: ActionName.make("acme/panel-ui/panel") },
    ]),
    ConversationUi.hooks.footer.on("filter", (items) =>
      items.filter(({ type }) => type === "acme/panel-ui/panel"),
    ),
  ],
});
