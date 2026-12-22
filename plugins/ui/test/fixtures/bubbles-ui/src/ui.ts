import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { RowView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const User = RowView("pico/conversation-ui/user");
const Text = Schema.Struct({ text: Schema.String });

// The user's messages as bubbles; every other row keeps the look its owner gives it.
const Bubble = Html.component({
  name: "Bubble",
  props: User.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.p
      .attr("aria-label", "Bubble")
      .style({
        alignSelf: "flex-end",
        background: "#dbeafe",
        borderRadius: "1rem",
        padding: "0.5rem 0.75rem",
        margin: "0.25rem 0 0.25rem auto",
        width: "fit-content",
      })
      .children(
        Option.match(Schema.decodeUnknownOption(Text)(h.props.row.data), {
          onNone: () => "",
          onSome: ({ text }) => text,
        }),
      ),
});

export default UiPlugin.define(UiPlugin.api("acme/bubbles-ui", {}), {
  replaces: User.toLayer(Bubble),
});
