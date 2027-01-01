import { type Entry, draftFor, isChangedEntry } from "./derive.ts";
import { controlView, idsOf } from "./fields.ts";
import { icon } from "@usepico/ui/client";
import { type Asks, type H, SettingsMessage, type SettingsModel } from "./state.ts";
import { undo } from "./bar-view.ts";
import { equal, read } from "./model/draft.ts";
import { showValue, searchTextOf } from "./model/rows.ts";
import { type SecretRow, secretSearchText } from "./model/secrets.ts";
import { matches } from "./model/search.ts";
import type { SettingsShown } from "./shown.ts";
import styles from "./settings.module.css";

type Mine = H<typeof SettingsMessage.Type>;

export const findBox = <Msg>(h: H<Msg>, ask: Asks<Msg>, text: string, label: string) =>
  h.div.class(styles.find).children(
    icon(h, "search", styles.icon),
    h.input
      .class(styles.input)
      .attrs({
        type: "search",
        "aria-label": label,
        placeholder: label,
        autocomplete: "off",
        spellcheck: "false",
        "data-testid": "settings-ui/field",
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
                .children(icon(h, "undo-2", styles.icon), h.s.children(was))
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

const secretRow = (h: Mine, model: SettingsModel, row: SecretRow) => {
  const { key, title } = row;
  const edit = model.secretEdits[key];
  const ids = idsOf(model.id, key);
  const typing = edit?.typing === true;
  const busy = edit?.sent != null;
  const message = edit?.error ?? row.error;
  const set = row.isSet === true;
  const field = (name: string) => `secret:${key}${name}`;
  const escapes = ({ key: pressed }: { readonly key: string }) =>
    pressed === "Escape" ? SettingsMessage.CancelledSecret({ key }) : undefined;
  return h.div
    .key(key)
    .attrs({ "data-setting": key, "data-secret": "" })
    .class(styles.set, typing && styles.wide)
    .children(
      h.div.children(
        h.div
          .class(styles.name)
          .children(h.span.class(styles.label).attr("id", ids.label).children(title)),
        h.div
          .class(styles.note, message !== null && styles.over)
          .children(
            h.p.class(styles.hint).attr("id", ids.hint).children(row.description),
            message !== null &&
              h.p.class(styles.err).attrs({ id: ids.error, role: "alert" }).children(message),
          ),
      ),
      typing
        ? h.div.class(styles.secretField).children(
            h.input
              .class(styles.input)
              .attrs({
                id: ids.control,
                type: "password",
                autocomplete: "new-password",
                autocapitalize: "off",
                autocorrect: "off",
                spellcheck: "false",
                "aria-labelledby": ids.label,
                "aria-describedby": message === null ? ids.hint : `${ids.hint} ${ids.error}`,
                "aria-invalid": edit?.error == null ? "false" : "true",
                "data-testid": "settings-ui/field",
                "data-field": field(""),
                "data-lpignore": "true",
                "data-1p-ignore": "",
                "data-bwignore": "true",
                "data-form-type": "other",
              })
              .value(edit?.text ?? "")
              .on("input", ({ value }) => SettingsMessage.TypedSecret({ key, text: value }))
              .on("keydown", (press) =>
                press.composing
                  ? undefined
                  : press.key === "Enter"
                    ? SettingsMessage.PressedSaveSecret({ key })
                    : escapes(press),
              ),
            h.button
              .class(styles.text)
              .attrs({
                type: "button",
                "aria-label": `Cancel ${title}`,
                "data-testid": "settings-ui/field",
                "data-field": field(":cancel"),
              })
              .on("click", SettingsMessage.CancelledSecret({ key }))
              .on("keydown", escapes)
              .children("Cancel"),
            h.button
              .class(styles.secretSave)
              .attrs({
                type: "button",
                "aria-label": `Save ${title}`,
                "data-testid": "settings-ui/field",
                "data-field": field(":save"),
                disabled: busy || edit?.text === "" ? "" : undefined,
              })
              .on("click", SettingsMessage.PressedSaveSecret({ key }))
              .on("keydown", escapes)
              .children("Save"),
          )
        : h.div.class(styles.secretSide).children(
            h.span
              .class(styles.secretState)
              .attr("data-secret-state", row.isSet === null ? "unknown" : set ? "set" : "not-set")
              .children(row.isSet === null ? "Unknown" : set ? "Set" : "Not set"),
            h.button
              .class(styles.text)
              .attrs({
                type: "button",
                "aria-label": `${set ? "Replace" : "Set"} ${title}`,
                "data-testid": "settings-ui/field",
                "data-field": field(":open"),
                disabled: busy ? "" : undefined,
              })
              .on("click", SettingsMessage.OpenedSecret({ key }))
              .children(set ? "Replace" : "Set"),
            set &&
              h.button
                .class(styles.text)
                .attrs({
                  type: "button",
                  "aria-label": `Remove ${title}`,
                  "data-testid": "settings-ui/field",
                  "data-field": field(":remove"),
                  disabled: busy ? "" : undefined,
                })
                .on("click", SettingsMessage.PressedRemoveSecret({ key }))
                .children("Remove"),
          ),
    );
};

export const settingsPane = (h: Mine, model: SettingsModel, shown: SettingsShown) => {
  const find = model.find;
  const rows = model.rows;
  const secrets = model.secrets;
  const secretRows = secrets._tag === "Listed" ? secrets.rows : [];
  const visible = shown.entries.filter(({ row: setting }) => matches(find, searchTextOf(setting)));
  const visibleSecrets = secretRows.filter((secret) => matches(find, secretSearchText(secret)));
  const owners = [
    ...new Set([...visible.map((entry) => entry.row.owner), ...visibleSecrets.map((s) => s.owner)]),
  ].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const byKey = new Map(shown.entries.map((entry) => [entry.row.key, entry]));
  const anything = shown.entries.length + secretRows.length > 0;
  return h.div.class(styles.pane).children(
    findBox(h, SettingsMessage, find, "Find a setting"),
    rows._tag === "Loading" && h.p.class(styles.muted).children("Loading the settings…"),
    rows._tag === "Failed" && h.p.class(styles.alert).attr("role", "alert").children(rows.text),
    secrets._tag === "Failed" &&
      h.p
        .class(styles.alert)
        .attr("role", "alert")
        .children(`The secrets could not be listed: ${secrets.text}`),
    rows._tag === "Listed" &&
      secrets._tag !== "Loading" &&
      !anything &&
      h.p.class(styles.muted).children("No plugin has a setting."),
    rows._tag === "Listed" &&
      anything &&
      visible.length + visibleSecrets.length === 0 &&
      nothingFound(h, SettingsMessage, "setting", find),
    owners.map((owner) =>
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
            visible
              .filter((entry) => entry.row.owner === owner)
              .map((each) => {
                const entry = byKey.get(each.row.key);
                return entry === undefined ? false : row(h, model, entry);
              }),
            visibleSecrets
              .filter((secret) => secret.owner === owner)
              .map((secret) => secretRow(h, model, secret)),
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
