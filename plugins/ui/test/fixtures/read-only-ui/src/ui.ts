import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { Composer, ComposerEvent } from "@usepico/composer-ui/api";
import { UiPlugin } from "@usepico/ui/client";

// A line in place of the message field; the rows keep the look their owner gives them.
const ReadOnly = Html.component({
  name: "ReadOnly",
  props: Composer.props,
  model: Schema.Struct({}),
  message: Schema.Never,
  events: ComposerEvent,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p.attr("role", "note").children(`Session ${h.props.session} is read-only`),
});

export default UiPlugin.define(UiPlugin.api("acme/read-only-ui", {}), {
  replaces: Composer.toLayer(ReadOnly),
});
