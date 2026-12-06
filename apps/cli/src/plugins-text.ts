import * as Duration from "effect/Duration";
import type { BootWarning, PluginReport, Plugins } from "@pico/host/api";

type PluginsView = typeof Plugins.actions.list.output.Type;
type OffReason = Extract<PluginReport["status"], { readonly _tag: "Off" }>["reason"];
type DisabledBy = Extract<OffReason, { readonly _tag: "Disabled" }>["by"];
type Clashing = Extract<OffReason, { readonly _tag: "DuplicateId" }>["plugins"][number];

const disabledText: Readonly<Record<DisabledBy, string>> = {
  Config: "disabled in pico.toml",
  Default: "off by default",
};

const clashingText = (plugin: Clashing): string => {
  switch (plugin._tag) {
    case "Directory":
      return `the plugin in ${plugin.dir}`;
    case "Builtin":
      return `the builtin ${plugin.id}`;
    case "Host":
      return `the host's plugin ${plugin.id}`;
  }
};

const skippedText = (plugins: ReadonlyArray<Clashing>, one: string, many: string) =>
  `skipped: ${plugins.map(clashingText).join(" and ")} ${plugins.length === 1 ? one : many}`;

const reasonText = (reason: OffReason): string => {
  switch (reason._tag) {
    case "Disabled":
      return disabledText[reason.by];
    case "BadSettings":
      return `bad settings: ${reason.message}`;
    case "Broken":
      return `broken: ${reason.message}`;
    case "SetupFailed":
      return `setup failed: ${reason.message}`;
    case "SetupTimedOut":
      return `its setup took longer than ${Duration.toMillis(reason.after)} ms`;
    case "Requires":
      return reason.plugins.length === 1
        ? `requires ${reason.plugins[0]}, which is off`
        : `requires ${reason.plugins.join(", ")}, which are off`;
    case "DuplicateId":
      return skippedText(reason.plugins, "has the same id", "have the same id");
    case "SharedName":
      return skippedText(
        reason.plugins,
        `is also named ${reason.name}`,
        `are also named ${reason.name}`,
      );
  }
};

const sourceText = (row: PluginReport): string => {
  switch (row._tag) {
    case "Directory":
      return row.dir;
    case "Builtin":
      return "builtin";
    case "Host":
      return "host";
  }
};

const warningText = (warning: BootWarning): string => {
  switch (warning._tag) {
    case "UnknownKey":
      return `pico.toml has the top-level key ${warning.key}, which pico does not read`;
    case "UnknownPlugin":
      return `pico.toml has a table for ${warning.id}, and no plugin has that id${
        warning.unloaded.length > 0 ? `; ${warning.unloaded.join(", ")} did not load` : ""
      }`;
    case "IgnoredTable":
      return `pico.toml's table for ${warning.id} is ignored, because the host keeps it on`;
  }
};

const statusText = (
  status: PluginReport["status"],
): { readonly word: string; readonly why: ReadonlyArray<string> } => {
  switch (status._tag) {
    case "On":
      return { word: "on ", why: [] };
    case "Off":
      return { word: "off", why: [`  ${reasonText(status.reason)}`] };
  }
};

export const pluginsText = (list: PluginsView): string => {
  const ids = list.plugins.map((row) => row.id ?? "(no id)");
  const width = Math.max(0, ...ids.map((id) => id.length));
  const rows = list.plugins.flatMap((row, index) => {
    const { word, why } = statusText(row.status);
    return [`${(ids[index] ?? "").padEnd(width)}  ${word}  ${sourceText(row)}`, ...why];
  });
  return [
    ...rows,
    ...list.warnings.map((warning) => `warning: ${warningText(warning)}`),
    `restart pending: ${list.restartPending ? "yes, pico.toml changed since the daemon started" : "no"}`,
  ].join("\n");
};

const labelOf = (rows: ReadonlyArray<PluginReport>, row: PluginReport): string =>
  row.id !== undefined && rows.filter(({ id }) => id === row.id).length > 1
    ? `${row.id} (${sourceText(row)})`
    : (row.id ?? sourceText(row));

export const offPluginsLines = (list: PluginsView): ReadonlyArray<string> => {
  const off = list.plugins.flatMap((row) =>
    row.status._tag === "On" || row.status.reason._tag === "Disabled"
      ? []
      : [`  ${labelOf(list.plugins, row)}: ${reasonText(row.status.reason)}`],
  );
  return off.length === 0 ? [] : ["off at boot:", ...off];
};
