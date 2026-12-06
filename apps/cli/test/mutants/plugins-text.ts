const plugins = "apps/cli/src/plugins.test.ts";
const offReason = "status shows why a plugin is off";
const offElsewhere = "status shows a builtin plugin, one whose setup timed out";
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
];
