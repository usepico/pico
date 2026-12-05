const plugins = "apps/cli/src/plugins.test.ts";
const offReason = "status shows why a plugin is off";
const offElsewhere = "status shows a builtin plugin, one whose setup timed out";
const rendered = "apps/cli/src/plugins-text.ts";

export default [
  {
    id: "plugins status has no text for a setup that timed out",
    file: rendered,
    find: '    case "SetupTimedOut":\n      return `its setup took longer than ${Duration.toMillis(reason.after)} ms`;\n',
    replace: "",
    catcher: { typecheck: rendered, line: "const reasonText = (reason: OffReason): string => {" },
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
];
