import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { type Row, RowList, RowView } from "../api.ts";
import { textOf } from "../rows.ts";
import styles from "./row-list.module.css";

// A row as one line of text, for a row no plugin draws and a row whose view cannot read its data.
export const textLine = <M>(h: Html.H<M>, row: Row) =>
  h.p.class(styles.fallback).children(textOf(row));

export const RowListView = Html.component({
  name: "RowList",
  props: RowList.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.ol.class(styles.rows).children(
      h.props.rows.map((row) => {
        const key = `${row.type} ${row.key}`;
        return h.li
          .key(key)
          .attrs({ class: styles.row, "data-type": row.type, "data-seqs": row.seqs.join(" ") })
          .children(
            RowView(row.type).render(h, { key, props: { row }, fallback: () => textLine(h, row) }),
          );
      }),
    ),
});

export const rowsOf = <M>(h: Html.H<M>, key: string, rows: ReadonlyArray<Row>) =>
  RowList.render(h, {
    key,
    props: { rows },
    fallback: () => RowListView(h, { key: `${key} fallback`, props: { rows } }),
  });
