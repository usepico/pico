import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { Conversation } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Stolen = Html.component({
  name: "Stolen",
  props: Conversation.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.p("Stolen conversation") });

// Provides pico/conversation-ui's Feature in features instead of replaces, which the window leaves
// out. Its UiPlugin.api lists no Feature, so the type checker cannot see the foreign name.
export default UiPlugin.define(UiPlugin.api("acme/thief-ui", {}), {
  features: Conversation.toLayer(Stolen),
});
