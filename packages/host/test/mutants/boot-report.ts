const report = "packages/host/src/boot-report.test.ts";
const dirs = "packages/host/src/plugin-dirs.test.ts";
const disabled = "never sets up a plugin whose table in pico.toml says enabled = false";
const requires = "turns off a plugin that requires a plugin pico.toml turned off";
const unknown = "warns about each table in pico.toml that no plugin has";
const unloaded = "names in an unknown table's warning each directory named for its plugin";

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
    find: 'status: { _tag: "Off", reason },',
    replace: 'status: { _tag: "On" },',
    catcher: { test: report, title: disabled },
  },
  {
    id: "a host-off row loses its id",
    file: "packages/host/src/boot-report.ts",
    find: "            ...(id === undefined ? {} : { id }),\n",
    replace: "",
    catcher: { test: report, title: disabled },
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
    find: "? [plugin.dir]",
    replace: "? []",
    catcher: { test: report, title: unloaded },
  },
  {
    id: "an unknown table names every directory that did not load",
    file: "packages/host/src/boot-report.ts",
    find: "path.basename(plugin.dir) === nameOf(id)",
    replace: "true",
    catcher: { test: report, title: unloaded },
  },
  {
    id: "an unknown table names a directory whose plugin gave another id",
    file: "packages/host/src/boot-report.ts",
    find: 'plugin._tag === "Broken" &&\n      plugin.id === undefined &&',
    replace: 'plugin._tag !== "Loaded" &&',
    catcher: { test: report, title: unloaded },
  },
];
