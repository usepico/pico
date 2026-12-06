const report = "packages/host/src/boot-report.test.ts";
const conflict = "packages/host/src/plugin-conflict.test.ts";
const dirs = "packages/host/src/plugin-dirs.test.ts";
const hostPlugins = "packages/host/src/host-plugins.test.ts";
const set = "packages/host/src/config-set.test.ts";
const defaults = "boots a home without pico.toml or state";
const defect = "dies of a defect, naming each place";
const unloaded = "disable a plugin that did not load but gave its id";
const misnamed = "turns off a plugin whose directory is not named for its id";

export default [
  {
    id: "the host starts no builtin",
    file: "packages/host/src/layer.ts",
    find: "        ...(yield* builtinsIn(options.builtins)),\n",
    replace: "",
    catcher: { test: report, title: defaults },
  },
  {
    id: "a builtin starts without the checks an imported module gets",
    file: "packages/host/src/builtin-plugins.ts",
    find: "Effect.matchEffect(definitionIn(builtin), {",
    replace: "Effect.matchEffect(Effect.succeed(builtin), {",
    catcher: { test: report, title: defaults },
  },
  {
    id: "a builtin core cannot use gives no id to config_set and plugins_disable",
    file: "packages/host/src/builtin-plugins.ts",
    find: '({ _tag: "Broken", source: { _tag: "Builtin", id }, id, message })',
    replace: '({ _tag: "Broken", source: { _tag: "Builtin", id }, message })',
    catcher: { test: "packages/host/src/plugins-switch.test.ts", title: unloaded },
  },
  {
    id: "a builtin without a plugin id boots as a Broken row that plugins_list cannot encode",
    file: "packages/host/src/builtin-plugins.ts",
    find: "id === undefined",
    replace: "false",
    catcher: {
      test: report,
      title: "fails the boot when a builtin has no plugin id the host can read",
    },
  },
  {
    id: "a defect names a builtin by the host",
    file: "packages/host/src/found-plugin.ts",
    find: `source._tag === "Builtin" ? "the daemon's builtins" : source.dir`,
    replace: `source._tag === "Builtin" ? "the host" : source.dir`,
    catcher: { test: conflict, title: defect },
  },
  {
    id: "a builtin that did not load is named as a directory in config_set's failure",
    file: "packages/host/src/known-plugin.ts",
    find: "did not load from ${placeOf(plugin.source)}",
    replace: "did not load from ${plugin.source._tag}",
    catcher: { test: set, title: "fails for an id no plugin has, for a plugin that did not load" },
  },
  {
    id: "config_get finds no settings for a started plugin",
    file: "packages/host/src/config-plugin.ts",
    find: "!settings.has(id)",
    replace: "true",
    catcher: { test: set, title: "writes settings the plugin's schema accepts" },
  },
  {
    id: "a builtin's row reads as a directory",
    file: "packages/host/src/boot-report.ts",
    find: '? { _tag: "Builtin", id: source.id, status }',
    replace: '? { _tag: "Directory", dir: "", id: source.id, status }',
    catcher: { test: hostPlugins, title: "stay on and take no settings" },
  },
  {
    id: "a plugin directory's row reads as a builtin",
    file: "packages/host/src/plugin-dirs.ts",
    find: 'onSuccess: (definition): Found => ({\n        _tag: "Loaded",\n        source: { _tag: "Directory", dir },',
    replace:
      'onSuccess: (definition): Found => ({\n        _tag: "Loaded",\n        source: { _tag: "Builtin", id: definition.api.id },',
    catcher: { test: dirs, title: misnamed },
  },
  {
    id: "a started plugin's row forgets where it was found",
    file: "packages/host/src/plan.ts",
    find: 'return { _tag: "Start", source, definition, settings: result.success };',
    replace:
      'return { _tag: "Start", source: { _tag: "Builtin", id: definition.api.id }, definition, settings: result.success };',
    catcher: { test: dirs, title: misnamed },
  },
];
