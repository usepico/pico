import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Layout } from "@usepico/ui/client";
import { FilePage } from "../api.ts";
import { icon } from "@usepico/ui/client";
import { Entry } from "../schemas.ts";
import { FileViewer } from "../viewer.ts";
import { collator, join } from "./names.ts";
import { placeFor } from "./place.ts";
import { MoveRows } from "./rows.ts";
import { sizeText } from "./size.ts";
import styles from "./files.module.css";

const By = Schema.Literals(["name", "size", "time"]);
type By = typeof By.Type;

const Place = Schema.Literals(["replace", "tab", "beside"]);

const Message = UiSchema.TaggedEnum({
  Sorted: { by: By },
  ToggledHidden: {},
  Opened: { name: Schema.String, kind: Schema.Literals(["file", "directory"]), where: Place },
  Climbed: { where: Place },
});

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const zone = DateTime.zoneMakeLocal();

const dateText = (at: number) => {
  const place = (time: number) =>
    DateTime.toParts(DateTime.makeZonedUnsafe(time, { timeZone: zone }));
  const { year, month, day } = place(at);
  return `${months[month - 1]} ${day}${year === place(DateTime.toEpochMillis(DateTime.nowUnsafe())).year ? "" : `, ${year}`}`;
};

const compare = (by: By, up: boolean) => (a: Entry, b: Entry) => {
  if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
  const byName = collator.compare(a.name, b.name);
  const direction = up ? 1 : -1;
  if (by === "name") return byName * direction;
  if (by === "time") return (a.mtime - b.mtime) * direction || byName;
  return a.kind === "directory" ? byName : (a.size - b.size) * direction || byName;
};

const parentOf = (path: string) => path.slice(0, Math.max(1, path.lastIndexOf("/")));

const DirectoryList = Html.component({
  name: "DirectoryList",
  props: Schema.Struct({
    path: Schema.String,
    entries: Schema.Array(Entry),
    truncated: Schema.Boolean,
  }),
  model: Schema.Struct({
    by: By,
    up: Schema.Boolean,
    hidden: Schema.Boolean,
  }),
  message: Message,
}).make({
  init: () => ({ by: "name", up: true, hidden: false }),
  update: {
    Sorted: ($, { by }) =>
      $.evolve({ by: () => by, up: (up) => ($.model.by === by ? !up : by === "name") }),
    ToggledHidden: ($) => $.evolve({ hidden: (hidden) => !hidden }),
    Opened: ($, { name, kind, where }) =>
      $.run(
        Layout.open(
          FilePage,
          { path: join($.props.path, name) },
          { where: kind === "directory" ? where : where === "replace" ? "tab" : where },
        ),
      ),
    Climbed: ($, { where }) =>
      $.props.path === "/"
        ? $.model
        : $.run(Layout.open(FilePage, { path: parentOf($.props.path) }, { where })),
  },
  view: (h, model) => {
    const { entries, truncated } = h.props;
    const hiddenCount = entries.filter(({ name }) => name.startsWith(".")).length;
    const shown = entries
      .filter(({ name }) => model.hidden || !name.startsWith("."))
      .toSorted(compare(model.by, model.up));
    const heading = (by: By, label: string, extra?: string) => {
      const sorted = model.by === by;
      return h.button
        .class(styles.sort, extra)
        .attrs({
          type: "button",
          "aria-label": sorted
            ? `${label}, sorted ${model.up ? "ascending" : "descending"}`
            : `Sort by ${label.toLowerCase()}`,
          ...(sorted ? { "data-sorted": "" } : {}),
        })
        .on("click", Message.Sorted({ by }))
        .children(label, sorted && icon(h, model.up ? "chevron-up" : "chevron-down", styles.icon));
    };
    return h.div
      .class(styles.list)
      .onMount(MoveRows().pipe(Mount.map((never) => never)))
      .children(
        h.div
          .class(styles.cols, styles.head)
          .children(
            heading("name", "Name"),
            heading("size", "Size", styles.num),
            heading("time", "Changed", `${styles.num} ${styles.date}`),
          ),
        shown.length === 0
          ? h.p.class(styles.notice).attr("role", "status").children("This folder is empty.")
          : h.ul
              .class(styles.rows)
              .attr("aria-label", "Entries")
              .children(
                shown.map(({ name, kind, size, mtime }) =>
                  h.li.key(name).children(
                    h.button
                      .class(styles.cols, styles.row, name.startsWith(".") && styles.dot)
                      .attr("type", "button")
                      .on("click", (click) => {
                        const where = placeFor(click, "replace");
                        return where === undefined
                          ? undefined
                          : Message.Opened({ name, kind, where });
                      })
                      .on(
                        "keydown",
                        (press) => {
                          const where = placeFor(press, "replace");
                          return press.key === "Backspace" && where !== undefined
                            ? Message.Climbed({ where })
                            : undefined;
                        },
                        { preventDefault: false },
                      )
                      .children(
                        h.span
                          .class(styles.name)
                          .children(
                            icon(
                              h,
                              kind === "directory" ? "folder" : "file",
                              styles.icon,
                              kind === "directory" ? styles.folder : undefined,
                            ),
                            h.span.attr("title", name).children(name),
                          ),
                        h.span
                          .class(styles.num)
                          .children(kind === "directory" ? "" : sizeText(size)),
                        h.span.class(styles.num, styles.date).children(dateText(mtime)),
                      ),
                  ),
                ),
              ),
        h.div.class(styles.foot).children(
          h.span.children(
            `${shown.length} ${shown.length === 1 ? "item" : "items"}`,
            truncated && " (the folder has more than it lists)",
          ),
          hiddenCount > 0 &&
            h.button
              .class(styles.toggle)
              .attrs({ type: "button", "aria-pressed": model.hidden ? "true" : "false" })
              .on("click", Message.ToggledHidden())
              .children(
                icon(h, "eye", styles.icon),
                `${model.hidden ? "Hide" : "Show"} ${hiddenCount} hidden`,
              ),
        ),
      );
  },
});

export const DirectoryView = FileViewer.directory((h, { file, entries, truncated }) =>
  DirectoryList(h, {
    key: "list",
    props: { path: file.path, entries, truncated },
    fallback: () => h.p.class(styles.notice).children("The folder could not be shown."),
  }),
);
