import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { languageOf } from "@usepico/highlight";
import { DiffView } from "../api.ts";
import styles from "./diff.module.css";
import { type Hunks, Rows, rowHeight } from "./rows.ts";

const labels = {
  modified: "Modified",
  added: "Added",
  deleted: "Deleted",
  renamed: "Renamed",
  copied: "Copied",
} as const;

// Columns a line takes in a monospace font, with a tab as two and a wide character as two. A
// chunk of rows clips what it draws outside its own box, so the width is never short.
const columns = (text: string) => {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    width += code === 9 || code >= 0x1100 ? 2 : 1;
  }
  return width;
};

const measured = new WeakMap<Hunks, { digits: number; columns: number; rows: number }>();

const measure = (hunks: Hunks) => {
  const known = measured.get(hunks);
  if (known !== undefined) return known;
  let digits = 1;
  let wide = 0;
  let rows = 0;
  for (const hunk of hunks)
    for (const { line, text } of hunk) {
      digits = Math.max(digits, String(line).length);
      wide = Math.max(wide, columns(text));
      rows++;
    }
  const found = { digits, columns: wide, rows };
  measured.set(hunks, found);
  return found;
};

export const DiffComponent = Html.component({
  name: "Diff",
  props: DiffView.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { path, from, change, hunks, notes, height } = h.props;
    const size = measure(hunks);
    const lang = languageOf(path) ?? "";
    return h.div.class(styles.diff).children(
      h.p
        .class(styles.header)
        .attr("data-testid", "diff-ui/header")
        .children(
          change !== undefined && [
            h.b.class(styles.change).attr("data-change", change).children(labels[change]),
            " ",
          ],
          from !== undefined && h.span.children(`${from} → `),
          h.span.children(path),
        ),
      size.rows > 0 &&
        h.div
          .class(styles.region, height === "capped" ? styles.capped : styles.content)
          .attrs({ role: "region", "aria-label": `Diff of ${path}`, tabindex: "0" })
          .style({
            "--digits": String(size.digits),
            "--cols": String(size.columns),
            "--row": `${rowHeight}px`,
          })
          .children(h.div.class(styles.rows).onMount(Rows({ hunks, lang }))),
      notes.map((note, at) => h.p.key(`note ${at}`).class(styles.note).children(note)),
    );
  },
});
