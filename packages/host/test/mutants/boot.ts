const report = "packages/host/src/boot-report.test.ts";
const dirs = "packages/host/src/plugin-dirs.test.ts";
const conflict = "packages/host/src/plugin-conflict.test.ts";
const defaults = "boots a home without pico.toml or state";
const builtinId = "boots with a directory plugin that has a builtin's id turned off";
const builtinName = "boots with a directory plugin that would start with the name of a builtin";
const brokenBuiltin = "turns off a directory plugin that loads and has the id of a broken builtin";
const requires = "turns off with Requires a plugin that requires a directory plugin a shared name";
const misnamed = "turns off a plugin whose directory is not named for its id";
const plan = "packages/host/src/plan.test.ts";
const userDefault = "applies the default of a plugin in <home>/user/plugins";

export default [
  {
    id: "the state directory is not made before core opens pico.db",
    file: "packages/host/src/layer.ts",
    find: "      yield* fs.makeDirectory(home.state, { recursive: true });\n",
    replace: "",
    catcher: { test: report, title: defaults },
  },
  {
    id: "a home without user/plugins fails the boot",
    file: "packages/host/src/layer.ts",
    find: "Effect.catchIf(isNotFound, () => Effect.succeed([]))",
    replace: "Effect.tap(() => Effect.void)",
    catcher: {
      test: report,
      title: "never sets up a plugin whose table in pico.toml says enabled = false",
    },
  },
  {
    id: "a duplicate id never turns a directory plugin off",
    file: "packages/host/src/layer.ts",
    find: "planOf(plugin, toml.plugins, duplicates)",
    replace: "planOf(plugin, toml.plugins, new Map())",
    catcher: { test: conflict, title: builtinId },
  },
  {
    id: "a shared name never turns a directory plugin off",
    file: "packages/host/src/layer.ts",
    find: "settled.map((plan) => unshared(plan, sharedNames))",
    replace: "settled",
    catcher: { test: conflict, title: requires },
  },
  {
    id: "the host hands core its plugins without what they require",
    file: "packages/host/src/layer.ts",
    find: "                definition,\n                settings,\n                yields:",
    replace:
      "                definition: { ...definition, requires: [] },\n                settings,\n                yields:",
    catcher: { test: conflict, title: requires },
  },
  {
    id: "a plugin turned off shares its name too",
    file: "packages/host/src/layer.ts",
    find: "nameClashes([...atHost, ...startedAt(settled)])",
    replace: "nameClashes([...atHost, ...located(found)])",
    catcher: { test: conflict, title: builtinName },
  },
  {
    id: "a broken builtin leaves its id to a directory plugin",
    file: "packages/host/src/layer.ts",
    find: 'located(found.filter(({ _tag }) => _tag !== "Misnamed"))',
    replace: 'located(found.filter(({ _tag }) => _tag === "Loaded"))',
    catcher: { test: conflict, title: brokenBuiltin },
  },
  {
    id: "a directory not named for its id counts for duplicate ids",
    file: "packages/host/src/layer.ts",
    find: 'located(found.filter(({ _tag }) => _tag !== "Misnamed"))',
    replace: "located(found)",
    catcher: { test: dirs, title: misnamed },
  },
  {
    id: "a plugin in user/plugins is on whatever its default",
    file: "packages/host/src/layer.ts",
    find: "pluginsIn(home.plugins, { onBootStep, deadline: options.importDeadline })",
    replace:
      'pluginsIn(home.plugins, { onBootStep, deadline: options.importDeadline }).pipe(Effect.map((all) => all.map((found) => found._tag === "Loaded" ? { ...found, definition: { ...found.definition, defaultEnabled: true } } : found)))',
    catcher: { test: plan, title: userDefault },
  },
];
