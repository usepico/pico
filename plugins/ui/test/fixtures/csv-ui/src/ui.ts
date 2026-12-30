import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { UiPlugin } from "@usepico/ui/client";
import { CsvUi, Rows, Table } from "./api.ts";

const rowsOf = Schema.decodeUnknownOption(Rows);

// A table drawn from spans, since an embed stands inside a paragraph.
const CsvTable = Html.component({
  name: "CsvTable",
  props: Table.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const table = Option.getOrUndefined(rowsOf(h.props.data));
    if (table === undefined) return h.span.children(h.props.alt);
    return h.span
      .attr("role", "table")
      .attr("aria-label", h.props.alt)
      .style({ display: "inline-table", border: "1px solid currentColor" })
      .children(
        table.rows.map((row, index) =>
          h.span
            .key(String(index))
            .attr("role", "row")
            .style({ display: "table-row", fontWeight: index === 0 ? "600" : "400" })
            .children(
              row.map((cell, column) =>
                h.span
                  .key(String(column))
                  .attr("role", "cell")
                  .style({ display: "table-cell", padding: "2px 10px" })
                  .children(cell),
              ),
            ),
        ),
      );
  },
});

export default UiPlugin.define(CsvUi, { features: Table.toLayer(CsvTable) });
