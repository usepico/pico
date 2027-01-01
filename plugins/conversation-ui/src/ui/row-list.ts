import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import type { Seq, SessionId } from "@usepico/transcript/api";
import { type Row, RowFooter, RowList, rowAttributes, RowView } from "../api.ts";
import { textOf } from "../rows.ts";
import { NearRows } from "./scroll/near-rows.ts";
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
    h.ol
      .class(styles.rows)
      .onMount(NearRows())
      .children(
        h.props.rows.map((row) => {
          const key = `${row.type} ${row.key}`;
          const { session, dimFrom } = h.props;
          const first = row.seqs[0];
          return h.li
            .key(key)
            .attrs({
              class: styles.row,
              ...rowAttributes(row),
              "data-dimmed":
                dimFrom !== undefined && first !== undefined && first >= dimFrom ? "" : undefined,
            })
            .children(
              RowView(row.type).render(h, {
                key,
                props: { session, row },
                fallback: () => textLine(h, row),
              }),
              RowFooter.render(h, {
                key: `${key} footer`,
                props: { session, row },
                fallback: () => h.span,
              }),
            );
        }),
      ),
});

export const rowsOf = <M>(
  h: Html.H<M>,
  key: string,
  session: SessionId,
  rows: ReadonlyArray<Row>,
  dimFrom?: Seq,
) => {
  const props = { session, rows, ...(dimFrom === undefined ? {} : { dimFrom }) };
  return RowList.render(h, {
    key,
    props,
    fallback: () => RowListView(h, { key: `${key} fallback`, props }),
  });
};
