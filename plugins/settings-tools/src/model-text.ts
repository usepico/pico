import type * as Schema from "effect/Schema";
import type { Problem, SettingsApi } from "@usepico/settings/api";

type Listed = (typeof SettingsApi.actions.list.output.Type)[number];

export const descriptions = {
  list: "List the settings of pico and of the plugins that are on, each with its key, title and description, its value and default, and the JSON Schema that a value must match. A setting that applies only when pico restarts says so while its saved value waits for that, and one whose stored value is not in use says why. A plugin that is off has no settings here. A secret, such as an API key, is listed with whether it is set and never its value: no tool reads or changes it, and the person sets it on the Settings page. Read it before settings_save, to find a key and the shape of its value.",
  save: "Change settings in one step that saves all of it or none. A value must match the schema settings_list shows for its key. A refused call saves nothing and lists every problem with its key and the place inside the value; correct them all and call again. Answers which settings were saved, and which of them apply only when pico restarts. A secret's key is refused. A call that sets and resets nothing saves nothing. When the call has no result because pico restarted, call settings_list to see what was saved before you repeat it.",
  set: "Each key to its new value, as JSON that matches the schema in settings_list",
  reset: "Keys to put back to their default values",
};

const shown = (value: Schema.Json) => JSON.stringify(value);

const settingText = (row: Listed) =>
  [
    `${row.key}: ${row.title}`,
    row.description,
    shown(row.value) === shown(row.default)
      ? `value: ${shown(row.value)} (the default)`
      : `value: ${shown(row.value)}, default: ${shown(row.default)}`,
    `accepts: ${shown(row.schema)}`,
    ...(row.needsRestart ? ["The saved value applies when pico restarts."] : []),
    ...(row.invalid === null
      ? []
      : [`The stored value is not used, so the default applies: ${row.invalid}`]),
  ].join("\n");

type Secret = (typeof SettingsApi.actions.secrets.output.Type)[number];

const secretText = (row: Secret) =>
  [
    `${row.key}: ${row.title} (a secret)`,
    row.description,
    row.isSet === null
      ? `Whether it is set could not be read: ${row.error}`
      : row.isSet
        ? "It is set."
        : "It is not set.",
    "Only the person sets it, on the Settings page. The value is not shown here.",
  ].join("\n");

// secrets is null when the keychain list as a whole failed, so that the settings still show.
export const listText = (rows: ReadonlyArray<Listed>, secrets: ReadonlyArray<Secret> | null) => {
  const blocks = [
    ...rows.map(settingText),
    ...(secrets === null
      ? ["The secrets could not be listed. Ask the person to open the Settings page."]
      : secrets.map(secretText)),
  ];
  return blocks.length === 0 ? "No setting or secret is declared." : blocks.join("\n\n");
};

const names = (keys: ReadonlyArray<string>) => keys.join(", ");

export const savedText = (
  set: ReadonlyArray<string>,
  reset: ReadonlyArray<string>,
  restart: ReadonlyArray<string> | null,
) =>
  [
    ...(set.length === 0 ? [] : [`Saved ${names(set)}.`]),
    ...(reset.length === 0 ? [] : [`Reset to the default: ${names(reset)}.`]),
    ...(restart === null
      ? ["Whether a saved setting waits for a restart could not be read; settings_list shows it."]
      : restart.length === 0
        ? []
        : [`Applies when pico restarts: ${names(restart)}.`]),
  ].join(" ");

const problemText = ({ key, path, message }: Problem) =>
  `${key}${path.length === 0 ? "" : ` at ${JSON.stringify(path)}`}: ${message}`;

export const refusedText = (problems: ReadonlyArray<Problem>) =>
  `Nothing was saved. ${problems.length === 1 ? "The problem is" : "The problems are"}:\n${problems.map((each) => `- ${problemText(each)}`).join("\n")}`;

export const nothingToSave =
  "Nothing was saved: set and reset are both empty. Give a key and its value in set, or a key in reset.";
