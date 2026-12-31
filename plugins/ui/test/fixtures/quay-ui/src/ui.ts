import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { RowFooter, RowList } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

// A list that draws the rows itself, each in a div of its own with the footer after it.
const QuayList = Html.component({
  name: "QuayList",
  props: RowList.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.section.attr("aria-label", "Quay list").children(
      h.props.rows.map((row) => {
        const key = `${row.type} ${row.key}`;
        const { session } = h.props;
        return h.div
          .key(key)
          .attr("data-quay-row", row.seqs.join(" "))
          .children(
            h.p(row.type),
            RowFooter.render(h, {
              key: `${key} footer`,
              props: { session, row },
              fallback: () => h.span,
            }),
          );
      }),
    ),
});

export default UiPlugin.define(UiPlugin.api("acme/quay-ui", {}), {
  replaces: Layer.mergeAll(RowList.toLayer(QuayList)),
});
