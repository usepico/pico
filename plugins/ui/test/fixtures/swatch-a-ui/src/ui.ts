import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import { UiPlugin } from "@usepico/ui/client";
import styles from "./swatch.module.css";

class Swatch extends Feature.Service<Swatch>()("acme/swatch-a-ui/swatch", {
  props: Schema.Struct({}),
}) {}

const SwatchView = Html.component({
  name: "Swatch",
  props: Swatch.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div
      .class(styles.row)
      .attr("aria-label", "Swatch A")
      .children(h.p.class(styles.title).children("Swatch A")),
});

export default UiPlugin.define(UiPlugin.api("acme/swatch-a-ui", { features: [Swatch] }), {
  features: Swatch.toLayer(SwatchView),
  tabs: [Swatch],
  sidebars: [Swatch],
});
