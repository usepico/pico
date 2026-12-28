import { type Entry, draftFor, isChangedEntry } from "./derive.ts";
import { controlView, idsOf } from "./fields.ts";
import { icon } from "./icons.ts";
import { type Asks, type H, SettingsMessage, type SettingsModel } from "./state.ts";
import { undo } from "./bar-view.ts";
import { equal, read } from "./model/draft.ts";
import { sectionsOf, showValue, searchTextOf } from "./model/rows.ts";
import { matches } from "./model/search.ts";
import type { SettingsShown } from "./shown.ts";
import styles from "./settings.module.css";

type Mine = H<typeof SettingsMessage.Type>;

export const findBox = <Msg>(h: H<Msg>, ask: Asks<Msg>, text: string, label: string) =>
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
        "data-field": "find",
      })
      .value(text)
      .on("input", ({ value }) => ask.Found({ text: value })),
  );

export const nothingFound = <Msg>(h: H<Msg>, ask: Asks<Msg>, thing: string, text: string) =>
  h.p
    .class(styles.empty)
    .children(
      `No ${thing} matches “${text.trim()}”. `,
      h.button
        .class(styles.text)
        .attr("type", "button")
        .on("click", ask.ClearedFind())
        .children("Clear search"),
    );

const row = (h: Mine, model: SettingsModel, entry: Entry) => {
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
                .on("click", SettingsMessage.Undone({ key }))
                .children(icon(h, "undo"), h.s.children(was))
            : differsFromDefault &&
                h.button
                  .class(styles.text)
                  .attrs({
                    type: "button",
                    "aria-label": `Reset ${title} to ${showValue(control, setting.default)}`,
                  })
                  .on("click", SettingsMessage.Reset({ key }))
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

export const settingsPane = (h: Mine, model: SettingsModel, shown: SettingsShown) => {
  const find = model.find;
  const rows = model.rows;
  const visible = shown.entries.filter(({ row: setting }) => matches(find, searchTextOf(setting)));
  const sections = sectionsOf(visible.map((entry) => entry.row));
  const byKey = new Map(shown.entries.map((entry) => [entry.row.key, entry]));
  return h.div.class(styles.pane).children(
    findBox(h, SettingsMessage, find, "Find a setting"),
    rows._tag === "Loading" && h.p.class(styles.muted).children("Loading the settings…"),
    rows._tag === "Failed" && h.p.class(styles.alert).attr("role", "alert").children(rows.text),
    rows._tag === "Listed" &&
      shown.entries.length === 0 &&
      h.p.class(styles.muted).children("No plugin has a setting."),
    rows._tag === "Listed" &&
      shown.entries.length > 0 &&
      visible.length === 0 &&
      nothingFound(h, SettingsMessage, "setting", find),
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

export const settingChanges = (h: Mine, model: SettingsModel, shown: SettingsShown) =>
  shown.changed.map(({ row, control }) => {
    const draft = model.drafts[row.key];
    const got = draft === undefined ? undefined : read(control, draft);
    const name = `${row.owner}: ${row.title}`;
    return h.li
      .key(row.key)
      .children(
        h.span.children(name),
        h.span.children(
          h.s.children(showValue(control, row.value)),
          " → ",
          got?.ok === true ? showValue(control, got.value) : "not valid yet",
        ),
        undo(h, name, SettingsMessage.Undone({ key: row.key })),
      );
  });
