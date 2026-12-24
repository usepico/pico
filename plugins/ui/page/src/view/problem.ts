import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";

export const Problem = Html.component({
  name: "Problem",
  props: Schema.Struct({ text: Schema.String }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p.attr("role", "alert").children(h.props.text),
});
