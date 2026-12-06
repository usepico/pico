import * as Duration from "effect/Duration";
import type { BootWarning, PluginReport, Plugins } from "@pico/host/api";

type PluginsView = typeof Plugins.actions.list.output.Type;
type Rows = PluginsView["plugins"];
type OffReason = Extract<PluginReport["status"], { readonly _tag: "Off" }>["reason"];
type DisabledBy = Extract<OffReason, { readonly _tag: "Disabled" }>["by"];
type Clashing = Extract<OffReason, { readonly _tag: "DuplicateId" }>["plugins"][number];
type PluginId = Clashing["id"];
type HookOrder = Extract<OffReason, { readonly _tag: "HookOrder" }>;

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

const skippedText = (plugins: ReadonlyArray<string>, one: string, many: string) =>
  `skipped: ${plugins.join(" and ")} ${plugins.length === 1 ? one : many}`;

const startedText = (rows: Rows, id: PluginId): string => {
  const row =
    rows.find((candidate) => candidate.id === id && candidate._tag !== "Directory") ??
    rows.find(
      (candidate) =>
        candidate.id === id &&
        !(candidate.status._tag === "Off" && candidate.status.reason._tag === "Broken"),
    );
  if (row === undefined) return id;
  return clashingText(
    row._tag === "Directory" ? { _tag: row._tag, id, dir: row.dir } : { _tag: row._tag, id },
  );
};

const hookText: Readonly<Record<HookOrder["hook"], string>> = {
  "action.call": "action.call",
  context: "context.init and context.entry",
};

const hookOrderText = (rows: Rows, reason: HookOrder): string => {
  const own = `its ${hookText[reason.hook]} handlers`;
  const handlers =
    reason.plugins.length === 0
      ? own
      : `${own} and those of ${reason.plugins.map((id) => startedText(rows, id)).join(" and ")}`;
  return reason.conflict === "cycle"
    ? `skipped: ${handlers} order each other in a cycle`
    : `skipped: ${handlers} ask for an order that before: "*" or after: "*" contradicts`;
};

const reasonText = (rows: Rows, reason: OffReason): string => {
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
      return skippedText(reason.plugins.map(clashingText), "has the same id", "have the same id");
    case "SharedName":
      return skippedText(
        reason.plugins.map(clashingText),
        `is also named ${reason.name}`,
        `are also named ${reason.name}`,
      );
    case "DuplicateAction":
      return reason.plugins.length === 0
        ? `skipped: it defines the action ${reason.action} more than once`
        : skippedText(
            reason.plugins.map((id) => startedText(rows, id)),
            `also defines the action ${reason.action}`,
            `also define the action ${reason.action}`,
          );
    case "RequiresCycle":
      return reason.plugins.length === 0
        ? "skipped: it requires itself"
        : `skipped: it requires ${reason.plugins.join(", which requires ")}, which requires it`;
    case "DuplicateProvider":
      return reason.plugins.length === 0
        ? `skipped: it registers the provider ${reason.provider} more than once`
        : skippedText(
            reason.plugins.map((id) => startedText(rows, id)),
            `also registers the provider ${reason.provider}`,
            `also register the provider ${reason.provider}`,
          );
    case "HookOrder":
      return hookOrderText(rows, reason);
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
  rows: Rows,
  status: PluginReport["status"],
): { readonly word: string; readonly why: ReadonlyArray<string> } => {
  switch (status._tag) {
    case "On":
      return { word: "on ", why: [] };
    case "Off":
      return { word: "off", why: [`  ${reasonText(rows, status.reason)}`] };
  }
};

export const pluginsText = (list: PluginsView): string => {
  const ids = list.plugins.map((row) => row.id ?? "(no id)");
  const width = Math.max(0, ...ids.map((id) => id.length));
  const rows = list.plugins.flatMap((row, index) => {
    const { word, why } = statusText(list.plugins, row.status);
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
      : [`  ${labelOf(list.plugins, row)}: ${reasonText(list.plugins, row.status.reason)}`],
  );
  return off.length === 0 ? [] : ["off at boot:", ...off];
};
