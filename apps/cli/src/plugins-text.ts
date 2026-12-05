import * as Schema from "effect/Schema";

const Reason = Schema.Struct({
  _tag: Schema.String,
  by: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  after: Schema.optionalKey(Schema.Finite),
  plugins: Schema.optionalKey(Schema.Array(Schema.String)),
});
type Reason = typeof Reason.Type;

const Row = Schema.Struct({
  _tag: Schema.String,
  id: Schema.optionalKey(Schema.String),
  dir: Schema.optionalKey(Schema.String),
  status: Schema.Struct({ _tag: Schema.String, reason: Schema.optionalKey(Reason) }),
});
type Row = typeof Row.Type;

const Warning = Schema.Struct({
  _tag: Schema.String,
  key: Schema.optionalKey(Schema.String),
  id: Schema.optionalKey(Schema.String),
  unloaded: Schema.optionalKey(Schema.Array(Schema.String)),
});
type Warning = typeof Warning.Type;

export const PluginsList = Schema.Struct({
  plugins: Schema.Array(Row),
  warnings: Schema.Array(Warning),
  restartPending: Schema.Boolean,
});

export const WriteResult = Schema.Struct({
  _tag: Schema.Literals(["Written", "Conflict"]),
  revision: Schema.String,
});

const reasonWords: Readonly<Record<string, string>> = {
  BadSettings: "bad settings",
  Broken: "broken",
  SetupFailed: "setup failed",
};

const reasonText = (reason: Reason): string => {
  switch (reason._tag) {
    case "Disabled":
      return reason.by === "Config" ? "disabled in pico.toml" : "off by default";
    case "Requires":
      return `requires ${(reason.plugins ?? []).join(", ")}, which is off`;
    case "SetupTimedOut":
      return `its setup took longer than ${reason.after ?? "?"} ms`;
    default:
      return `${reasonWords[reason._tag] ?? reason._tag}: ${reason.message ?? ""}`;
  }
};

const sourceText = (row: Row): string =>
  row._tag === "Directory" ? (row.dir ?? "") : row._tag.toLowerCase();

const warningText = (warning: Warning): string => {
  switch (warning._tag) {
    case "UnknownKey":
      return `pico.toml has the top-level key ${warning.key}, which pico does not read`;
    case "UnknownPlugin":
      return `pico.toml has a table for ${warning.id}, and no plugin has that id${
        (warning.unloaded ?? []).length > 0
          ? `; ${(warning.unloaded ?? []).join(", ")} did not load`
          : ""
      }`;
    case "IgnoredTable":
      return `pico.toml's table for ${warning.id} is ignored, because the host keeps it on`;
    default:
      return warning._tag;
  }
};

export const pluginsText = (list: typeof PluginsList.Type): string => {
  const ids = list.plugins.map((row) => row.id ?? "(no id)");
  const width = Math.max(0, ...ids.map((id) => id.length));
  const rows = list.plugins.flatMap((row, index) => {
    const on = row.status._tag === "On";
    const line = `${(ids[index] ?? "").padEnd(width)}  ${on ? "on " : "off"}  ${sourceText(row)}`;
    return row.status.reason === undefined ? [line] : [line, `  ${reasonText(row.status.reason)}`];
  });
  return [
    ...rows,
    ...list.warnings.map((warning) => `warning: ${warningText(warning)}`),
    `restart pending: ${list.restartPending ? "yes, pico.toml changed since the daemon started" : "no"}`,
  ].join("\n");
};
