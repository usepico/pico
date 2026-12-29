import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import { icon, Icons, UiPlugin } from "@usepico/ui/client";

declare module "@usepico/ui/client" {
  interface PluginIcons {
    "acme-db-ui-table": true;
  }
}

class Tables extends Feature.Service<Tables>()("acme/db-ui/tables", {
  props: Schema.Struct({}),
}) {}

const TablesView = Html.component({
  name: "Tables",
  props: Tables.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div
      .attr("aria-label", "Tables")
      .children(h.p.children(icon(h, "acme-db-ui-table"), "Tables")),
});

export default UiPlugin.define(UiPlugin.api("acme/db-ui", { features: [Tables] }), {
  features: Tables.toLayer(TablesView),
  tabs: [Tables],
  hooks: [
    Icons.on("init", (icons) => ({
      ...icons,
      "acme-db-ui-table": { paint: "stroke", paths: ["M3 6h18", "M3 12h18", "M3 18h18"] },
    })),
  ],
});
