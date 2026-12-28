import { type Entry, draftFor, isChangedEntry } from "./derive.ts";
import { controlView, idsOf } from "./fields.ts";
import { icon } from "./icons.ts";
import { type H, Message } from "./state.ts";
import { equal, read } from "./model/draft.ts";
import { sectionsOf, showValue, searchTextOf } from "./model/rows.ts";
import { matches } from "./model/search.ts";
import type { Shown } from "./shown.ts";
import styles from "./settings.module.css";
import type { Model } from "./state.ts";

export const findBox = (h: H, page: "settings" | "plugins", text: string, label: string) =>
  h.div.class(styles.find).children(
    icon(h, "search"),
    h.input
      .class(styles.input)
      .attrs({
        type: "search",
        "aria-label": label,
        placeholder: label,
        autocomplete: "off",
        spellcheck: "false",
        "data-field": `find:${page}`,
      })
      .value(text)
      .on("input", ({ value }) => Message.Found({ page, text: value })),
  );

export const nothingFound = (h: H, page: "settings" | "plugins", thing: string, text: string) =>
  h.p
    .class(styles.empty)
    .children(
      `No ${thing} matches “${text.trim()}”. `,
      h.button
        .class(styles.text)
        .attr("type", "button")
        .on("click", Message.ClearedFind({ page }))
        .children("Clear search"),
    );

const row = (h: H, model: Model, entry: Entry) => {
  const { row: setting, control } = entry;
  const { key, title } = setting;
  const ids = idsOf(model.id, key);
  const draft = draftFor(entry, model.drafts);
  const problems = model.problems[key] ?? [];
  const changed = isChangedEntry(entry, model.drafts);
  const got = read(control, draft);
  const differsFromDefault = !got.ok || !equal(got.value, setting.default);
  const { side, below, wide } = controlView(h, entry, draft, problems, ids);
  const was = showValue(control, setting.value);
  const messages = [...new Set(problems.map(({ message }) => message))];
  const single =
    control.kind !== "list" &&
    control.kind !== "dict" &&
    (control.kind !== "json" || control.feature === null);
  return h.div
    .key(key)
    .attr("data-setting", key)
    .class(styles.set, changed && styles.changed, wide && styles.wide)
    .children(
      h.div.children(
        h.div.class(styles.name).children(
          single
            ? h.label.class(styles.label).attrs({ id: ids.label, for: ids.control }).children(title)
            : h.span.class(styles.label).attr("id", ids.label).children(title),
          changed
            ? h.button
                .class(styles.old)
                .attrs({
                  type: "button",
                  "aria-label": `Undo ${title}, was ${was}`,
                  title: `Undo, was ${was}`,
                })
                .on("click", Message.Undone({ key }))
                .children(icon(h, "undo"), h.s.children(was))
            : differsFromDefault &&
                h.button
                  .class(styles.text)
                  .attrs({
                    type: "button",
                    "aria-label": `Reset ${title} to ${showValue(control, setting.default)}`,
                  })
                  .on("click", Message.Reset({ key }))
                  .children("Reset"),
        ),
        h.div
          .class(styles.note, messages.length > 0 && styles.over)
          .children(
            h.p.class(styles.hint).attr("id", ids.hint).children(setting.description),
            messages.length > 0 &&
              h.p.class(styles.err).attrs({ id: ids.error }).children(messages.join(" ")),
          ),
      ),
      side,
      below,
      setting.invalid !== null &&
        h.p
          .class(styles.invalidNote)
          .children(
            `The saved value no longer fits (${setting.invalid}), so this shows the default.`,
          ),
    );
};

export const settingsPane = (h: H, model: Model, shown: Shown) => {
  const find = model.finds.settings;
  const rows = model.rows;
  const visible = shown.entries.filter(({ row: setting }) => matches(find, searchTextOf(setting)));
  const sections = sectionsOf(visible.map((entry) => entry.row));
  const byKey = new Map(shown.entries.map((entry) => [entry.row.key, entry]));
  return h.div
    .class(styles.pane)
    .attrs({
      role: "tabpanel",
      id: `${model.id}:pane:settings`,
      "aria-labelledby": `${model.id}:tab:settings`,
    })
    .children(
      findBox(h, "settings", find, "Find a setting"),
      rows._tag === "Loading" && h.p.class(styles.muted).children("Loading the settings…"),
      rows._tag === "Failed" && h.p.class(styles.alert).attr("role", "alert").children(rows.text),
      rows._tag === "Listed" &&
        shown.entries.length === 0 &&
        h.p.class(styles.muted).children("No plugin has a setting."),
      rows._tag === "Listed" &&
        shown.entries.length > 0 &&
        visible.length === 0 &&
        nothingFound(h, "settings", "setting", find),
      sections.map(({ owner, rows: inSection }) =>
        h.section
          .key(owner)
          .class(styles.section)
          .attr("aria-labelledby", `${model.id}:section:${owner}`)
          .children(
            h.h2
              .class(styles.sectionTitle)
              .attr("id", `${model.id}:section:${owner}`)
              .children(owner),
            h.div.children(
              inSection.map((each) => {
                const entry = byKey.get(each.key);
                return entry === undefined ? false : row(h, model, entry);
              }),
            ),
          ),
      ),
    );
};
