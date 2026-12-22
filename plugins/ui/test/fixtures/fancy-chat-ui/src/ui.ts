import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { Conversation } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Original = UiPlugin.original(Conversation);

// pico/conversation-ui's conversation under a header of its own.
const Wrapped = Html.component({
  name: "FancyChat",
  props: Conversation.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div
      .style({ display: "flex", flexDirection: "column", height: "100%" })
      .children(
        h.header.attr("aria-label", "Fancy chat").children("Fancy chat"),
        Original.render(h, {
          key: "original",
          props: h.props,
          fallback: () => h.p("The conversation is not available"),
        }),
      ),
});

export default UiPlugin.define(UiPlugin.api("acme/fancy-chat-ui", {}), {
  replaces: Conversation.toLayer(Wrapped),
});
