const report = "packages/host/src/boot-report.test.ts";
const dirs = "packages/host/src/plugin-dirs.test.ts";
const conflict = "packages/host/src/plugin-conflict.test.ts";
const defaults = "boots a home without pico.toml or state";
const sameId = "fails the boot naming every place that defines the same plugin id";
const sameName = "fails the boot naming the plugins that would start with one name";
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
    id: "one id in two directories boots",
    file: "packages/host/src/layer.ts",
    find: "yield* uniqueIds(",
    replace: "void (",
    catcher: { test: conflict, title: sameId },
  },
  {
    id: "two started plugins with one name boot",
    file: "packages/host/src/layer.ts",
    find: "yield* uniqueNames(",
    replace: "void (",
    catcher: { test: conflict, title: sameName },
  },
  {
    id: "a plugin turned off shares its name too",
    file: "packages/host/src/layer.ts",
    find: "yield* uniqueNames([...atHost, ...startedAt(started)]);",
    replace: "yield* uniqueNames([...atHost, ...located(found)]);",
    catcher: { test: conflict, title: sameName },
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
