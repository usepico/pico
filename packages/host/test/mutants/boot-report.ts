const report = "packages/host/src/boot-report.test.ts";
const dirs = "packages/host/src/plugin-dirs.test.ts";
const disabled = "never sets up a plugin whose table in pico.toml says enabled = false";
const requires = "turns off a plugin that requires a plugin pico.toml turned off";
const unknown = "warns about each table in pico.toml that no plugin has";
const unloaded = "names in an unknown table's warning each Broken directory named for the table's";

export default [
  {
    id: "every pico.toml table counts as unknown",
    file: "packages/host/src/boot-report.ts",
    find: ".filter((id) => !known.has(id))",
    replace: ".filter(() => true)",
    catcher: { test: report, title: unknown },
  },
  {
    id: "no pico.toml table counts as unknown",
    file: "packages/host/src/boot-report.ts",
    find: ".filter((id) => !known.has(id))",
    replace: ".filter(() => false)",
    catcher: { test: report, title: unknown },
  },
  {
    id: "an unusable plugin's id counts as unknown",
    file: "packages/host/src/boot-report.ts",
    find: "found.flatMap((plugin) => idOf(plugin) ?? [])",
    replace:
      'found.flatMap((plugin) => (plugin._tag === "Loaded" ? [plugin.definition.api.id] : []))',
    catcher: { test: report, title: unknown },
  },
  {
    id: "a plugin turned off by the host reports On",
    file: "packages/host/src/boot-report.ts",
    find: '{ _tag: "Off", reason: plan.reason }',
    replace: '{ _tag: "On" }',
    catcher: { test: report, title: disabled },
  },
  {
    id: "a host-off row loses its id",
    file: "packages/host/src/boot-report.ts",
    find: "rowOf(plan.source, plan.id, ",
    replace: "rowOf(plan.source, undefined, ",
    catcher: {
      test: "packages/host/src/plan.test.ts",
      title: "applies the default of a plugin in <home>/user/plugins",
    },
  },
  {
    id: "the report ignores core's statuses",
    file: "packages/host/src/boot-report.ts",
    find: "const status = statuses.get(id);",
    replace: 'const status = { _tag: "On" } as const;',
    catcher: { test: report, title: requires },
  },
  {
    id: "a directory not named for its id hides its id from pico.toml",
    file: "packages/host/src/boot-report.ts",
    find: "found.flatMap((plugin) => idOf(plugin) ?? [])",
    replace: 'found.flatMap((plugin) => (plugin._tag === "Misnamed" ? [] : (idOf(plugin) ?? [])))',
    catcher: { test: dirs, title: "counts the id of a directory not named for it as known" },
  },
  {
    id: "an unknown table names no directory that did not load",
    file: "packages/host/src/boot-report.ts",
    find: "? [plugin.source.dir]",
    replace: "? []",
    catcher: { test: report, title: unloaded },
  },
  {
    id: "an unknown table names every directory that did not load",
    file: "packages/host/src/boot-report.ts",
    find: "path.basename(plugin.source.dir) === nameOf(key)",
    replace: "true",
    catcher: { test: report, title: unloaded },
  },
  {
    id: "an unknown table names only directories that gave no id",
    file: "packages/host/src/boot-report.ts",
    find: 'plugin._tag !== "Loaded" &&',
    replace: 'plugin._tag === "Broken" && plugin.id === undefined &&',
    catcher: { test: report, title: unloaded },
  },
  {
    id: "an unknown table leaves out a directory not named for its id",
    file: "packages/host/src/boot-report.ts",
    find: 'plugin._tag !== "Loaded" &&',
    replace: 'plugin._tag === "Broken" &&',
    catcher: { test: report, title: unloaded },
  },
  {
    id: "an unknown table names a directory whose plugin loaded",
    file: "packages/host/src/boot-report.ts",
    find: 'plugin._tag !== "Loaded" &&',
    replace: "true &&",
    catcher: { test: report, title: unloaded },
  },
  {
    id: "a table whose key is not a plugin id names directories",
    file: "packages/host/src/boot-report.ts",
    find: "    isPluginId(key)\n",
    replace: "    true\n",
    catcher: { test: report, title: "names no directory in the warning for a table whose key" },
  },
  {
    id: "an unknown table's warning leaves out the directories that did not load",
    file: "packages/host/src/api/boot-warning.ts",
    find: "    unloaded: Schema.Array(Schema.String),\n",
    replace: "",
    catcher: {
      test: "apps/cli/src/plugins.test.ts",
      title: "status lists each plugin on or off, the boot warnings",
    },
  },
];
