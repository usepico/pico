const plugins = "apps/cli/src/plugins.test.ts";
const offReason = "status shows why a plugin is off";
const offElsewhere = "status shows a builtin plugin, one whose setup timed out";
const conflicts = "status shows each conflict that turned a plugin off";
const rendered = "apps/cli/src/plugins-text.ts";
const restart = "apps/cli/src/daemon-restart.test.ts";
const upOff =
  "waits until the new daemon is up, then prints it and the plugins it could not turn on at boot";

export default [
  {
    id: "plugins status has no text for a setup that timed out",
    file: rendered,
    find: '    case "SetupTimedOut":\n      return `its setup took longer than ${Duration.toMillis(reason.after)} ms`;\n',
    replace: "",
    catcher: {
      typecheck: rendered,
      line: "const reasonText = (rows: Rows, reason: OffReason): string => {",
    },
  },
  {
    id: "plugins status has no text for a builtin plugin",
    file: rendered,
    find: '    case "Builtin":\n      return "builtin";\n',
    replace: "",
    catcher: { typecheck: rendered, line: "const sourceText = (row: PluginReport): string => {" },
  },
  {
    id: "plugins status has no text for an ignored table",
    file: rendered,
    find: '    case "IgnoredTable":\n      return `pico.toml\'s table for ${warning.id} is ignored, because the host keeps it on`;\n',
    replace: "",
    catcher: {
      typecheck: rendered,
      line: "const warningText = (warning: BootWarning): string => {",
    },
  },
  {
    id: "plugins status has no text for a plugin off by default",
    file: rendered,
    find: '  Default: "off by default",\n',
    replace: "",
    catcher: {
      typecheck: rendered,
      line: "const disabledText: Readonly<Record<DisabledBy, string>> = {",
    },
  },
  {
    id: "a setup that timed out shows its seconds",
    file: rendered,
    find: "${Duration.toMillis(reason.after)} ms",
    replace: "${Duration.toSeconds(reason.after)} ms",
    catcher: { test: plugins, title: offElsewhere },
  },
  {
    id: "a builtin plugin shows as a directory",
    file: rendered,
    find: '      return "builtin";',
    replace: '      return "";',
    catcher: { test: plugins, title: offElsewhere },
  },
  {
    id: "a plugin whose setup failed reads as broken",
    file: rendered,
    find: "      return `setup failed: ${reason.message}`;",
    replace: "      return `broken: ${reason.message}`;",
    catcher: { test: plugins, title: offReason },
  },
  {
    id: "a plugin off by default reads as disabled in pico.toml",
    file: rendered,
    find: '  Default: "off by default",',
    replace: '  Default: "disabled in pico.toml",',
    catcher: { test: plugins, title: offReason },
  },
  {
    id: "a plugin that requires two plugins says which is off",
    file: rendered,
    find: "which are off`",
    replace: "which is off`",
    catcher: { test: plugins, title: offElsewhere },
  },
  {
    id: "plugins status has no text for a duplicate id",
    file: rendered,
    find: '    case "DuplicateId":\n      return skippedText(reason.plugins.map(clashingText), "has the same id", "have the same id");\n',
    replace: "",
    catcher: {
      typecheck: rendered,
      line: "const reasonText = (rows: Rows, reason: OffReason): string => {",
    },
  },
  {
    id: "plugins status has no text for a shared name",
    file: rendered,
    find: '    case "SharedName":\n      return skippedText(\n        reason.plugins.map(clashingText),\n        `is also named ${reason.name}`,\n        `are also named ${reason.name}`,\n      );\n',
    replace: "",
    catcher: {
      typecheck: rendered,
      line: "const reasonText = (rows: Rows, reason: OffReason): string => {",
    },
  },
  {
    id: "plugins status has no text for a plugin of the host in a clash",
    file: rendered,
    find: '    case "Host":\n      return `the host\'s plugin ${plugin.id}`;\n',
    replace: "",
    catcher: { typecheck: rendered, line: "const clashingText = (plugin: Clashing): string => {" },
  },
  {
    id: "a builtin in a clash reads as a plugin of the host",
    file: rendered,
    find: "      return `the builtin ${plugin.id}`;",
    replace: "      return `the host's plugin ${plugin.id}`;",
    catcher: { test: plugins, title: offReason },
  },
  {
    id: "a directory in a clash is named by its id",
    file: rendered,
    find: "      return `the plugin in ${plugin.dir}`;",
    replace: "      return `the plugin ${plugin.id}`;",
    catcher: { test: plugins, title: offElsewhere },
  },
  {
    id: "a clash with two plugins reads as a clash with one",
    file: rendered,
    find: "${plugins.length === 1 ? one : many}",
    replace: "${one}",
    catcher: { test: plugins, title: offElsewhere },
  },
  {
    id: "a shared name leaves out the name",
    file: rendered,
    find: "`is also named ${reason.name}`",
    replace: '"is also named"',
    catcher: { test: plugins, title: offReason },
  },
  {
    id: "an off-at-boot line names a plugin by an id another plugin has too",
    file: rendered,
    find: "row.id !== undefined && rows.filter(({ id }) => id === row.id).length > 1",
    replace: "false",
    catcher: { test: restart, title: upOff },
  },
  {
    id: "an off-at-boot line names where a plugin is from when its id is its own",
    file: rendered,
    find: "rows.filter(({ id }) => id === row.id).length > 1",
    replace: "rows.filter(({ id }) => id === row.id).length > 0",
    catcher: { test: restart, title: upOff },
  },
  {
    id: "plugins status has no text for a duplicate action",
    file: rendered,
    find: '    case "DuplicateAction":\n      return reason.plugins.length === 0\n        ? `skipped: it defines the action ${reason.action} more than once`\n        : skippedText(\n            reason.plugins.map((id) => startedText(rows, id)),\n            `also defines the action ${reason.action}`,\n            `also define the action ${reason.action}`,\n          );\n',
    replace: "",
    catcher: {
      typecheck: rendered,
      line: "const reasonText = (rows: Rows, reason: OffReason): string => {",
    },
  },
  {
    id: "plugins status has no text for a requires cycle",
    file: rendered,
    find: '    case "RequiresCycle":\n      return reason.plugins.length === 0\n        ? "skipped: it requires itself"\n        : `skipped: it requires ${reason.plugins.join(", which requires ")}, which requires it`;\n',
    replace: "",
    catcher: {
      typecheck: rendered,
      line: "const reasonText = (rows: Rows, reason: OffReason): string => {",
    },
  },
  {
    id: "plugins status has no text for a duplicate provider",
    file: rendered,
    find: '    case "DuplicateProvider":\n      return reason.plugins.length === 0\n        ? `skipped: it registers the provider ${reason.provider} more than once`\n        : skippedText(\n            reason.plugins.map((id) => startedText(rows, id)),\n            `also registers the provider ${reason.provider}`,\n            `also register the provider ${reason.provider}`,\n          );\n',
    replace: "",
    catcher: {
      typecheck: rendered,
      line: "const reasonText = (rows: Rows, reason: OffReason): string => {",
    },
  },
  {
    id: "plugins status has no text for a hook order",
    file: rendered,
    find: '    case "HookOrder":\n      return hookOrderText(rows, reason);\n',
    replace: "",
    catcher: {
      typecheck: rendered,
      line: "const reasonText = (rows: Rows, reason: OffReason): string => {",
    },
  },
  {
    id: "a core reason names a plugin by a broken directory that has its id",
    file: rendered,
    find: '      !(candidate.status._tag === "Off" && candidate.status.reason._tag === "Broken"),',
    replace: "      true,",
    catcher: { test: plugins, title: conflicts },
  },
  {
    id: "a core reason leaves out an id no row has",
    file: rendered,
    find: "  if (row === undefined) return id;",
    replace: '  if (row === undefined) return "a plugin";',
    catcher: { test: plugins, title: conflicts },
  },
  {
    id: "a duplicate action with two other plugins reads as one",
    file: rendered,
    find: "`also define the action ${reason.action}`",
    replace: "`also defines the action ${reason.action}`",
    catcher: { test: plugins, title: conflicts },
  },
  {
    id: "a duplicate action a plugin has alone names no action",
    file: rendered,
    find: "`skipped: it defines the action ${reason.action} more than once`",
    replace: '"skipped: it defines an action more than once"',
    catcher: { test: plugins, title: conflicts },
  },
  {
    id: "a requires cycle leaves out the way back",
    file: rendered,
    find: '`skipped: it requires ${reason.plugins.join(", which requires ")}, which requires it`',
    replace: '`skipped: it requires ${reason.plugins.join(", ")}`',
    catcher: { test: plugins, title: conflicts },
  },
  {
    id: "a plugin that requires itself reads as an empty cycle",
    file: rendered,
    find: '        ? "skipped: it requires itself"',
    replace: '        ? "skipped: it requires , which requires it"',
    catcher: { test: plugins, title: conflicts },
  },
  {
    id: "a duplicate provider leaves out the provider",
    file: rendered,
    find: "`also registers the provider ${reason.provider}`",
    replace: '"also registers a provider"',
    catcher: { test: plugins, title: conflicts },
  },
  {
    id: "a duplicate provider a plugin has alone leaves out the provider",
    file: rendered,
    find: "`skipped: it registers the provider ${reason.provider} more than once`",
    replace: '"skipped: it registers a provider more than once"',
    catcher: { test: plugins, title: conflicts },
  },
  {
    id: "a context hook order names a hook that no list shows",
    file: rendered,
    find: '  context: "context.init and context.entry",',
    replace: '  context: "context",',
    catcher: { test: plugins, title: conflicts },
  },
  {
    id: "a hook order leaves out the other plugins",
    file: rendered,
    find: '      : `${own} and those of ${reason.plugins.map((id) => startedText(rows, id)).join(" and ")}`;',
    replace: "      : own;",
    catcher: { test: plugins, title: conflicts },
  },
  {
    id: "a wildcard contradiction reads as a cycle",
    file: rendered,
    find: '  return reason.conflict === "cycle"\n',
    replace: "  return true\n",
    catcher: { test: plugins, title: conflicts },
  },
  {
    id: "an off-at-boot line names the other plugins in a conflict by id alone",
    file: rendered,
    find: "reasonText(list.plugins, row.status.reason)",
    replace: "reasonText([], row.status.reason)",
    catcher: { test: restart, title: upOff },
  },
  {
    id: "restart leaves out a plugin a requires cycle turned off",
    file: rendered,
    find: '    row.status._tag === "On" || row.status.reason._tag === "Disabled"\n',
    replace:
      '    row.status._tag === "On" || row.status.reason._tag === "Disabled" || row.status.reason._tag === "RequiresCycle"\n',
    catcher: { test: restart, title: upOff },
  },
  {
    id: "restart leaves out a plugin a shared provider name turned off",
    file: rendered,
    find: '    row.status._tag === "On" || row.status.reason._tag === "Disabled"\n',
    replace:
      '    row.status._tag === "On" || row.status.reason._tag === "Disabled" || row.status.reason._tag === "DuplicateProvider"\n',
    catcher: { test: restart, title: upOff },
  },
  {
    id: "restart leaves out a plugin a hook order conflict turned off",
    file: rendered,
    find: '    row.status._tag === "On" || row.status.reason._tag === "Disabled"\n',
    replace:
      '    row.status._tag === "On" || row.status.reason._tag === "Disabled" || row.status.reason._tag === "HookOrder"\n',
    catcher: { test: restart, title: upOff },
  },
];
