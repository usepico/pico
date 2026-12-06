const report = "packages/host/src/boot-report.test.ts";
const dirs = "packages/host/src/plugin-dirs.test.ts";
const conflict = "packages/host/src/plugin-conflict.test.ts";
const thrown = "packages/host/src/thrown.test.ts";
const defaults = "boots a home without pico.toml or state";
const skips = "reads each directory in <home>/user/plugins after the builtins";
const sameId = "fails the boot naming every place that defines the same plugin id";
const textless = "turns off a plugin that throws a value with no text form";
const misnamed = "turns off a plugin whose directory is not named for its id";
const copiedUnusable = "turns off a copy of a plugin whose default export core cannot use";

const twoHung =
  "comes up when a plugin's import and another's setup each hang past the ready timeout";
export default [
  {
    id: "node_modules is read as a plugin directory",
    file: "packages/host/src/plugin-dirs.ts",
    find: 'name === "node_modules" || name.startsWith(".")',
    replace: 'name.startsWith(".")',
    catcher: { test: dirs, title: skips },
  },
  {
    id: "a name that starts with a dot is read as a plugin directory",
    file: "packages/host/src/plugin-dirs.ts",
    find: 'name === "node_modules" || name.startsWith(".")',
    replace: 'name === "node_modules"',
    catcher: { test: dirs, title: skips },
  },
  {
    id: "plugin directories are read in reverse name order",
    file: "packages/host/src/plugin-dirs.ts",
    find: ".filter((name) => !skipped(name)).toSorted()",
    replace: ".filter((name) => !skipped(name)).toSorted().toReversed()",
    catcher: { test: report, title: defaults },
  },
  {
    id: "a file in a plugin root is read as a plugin directory",
    file: "packages/host/src/plugin-dirs.ts",
    find: 'type === "Directory" ? Option.some(imported(dir, name, imports)) : Option.none(),',
    replace: "Option.some(imported(dir, name, imports)),",
    catcher: { test: dirs, title: skips },
  },
  {
    id: "a directory without package.json is a plugin",
    file: "packages/host/src/plugin-dirs.ts",
    find: 'const required = ["package.json", "src/index.ts"];',
    replace: 'const required = ["src/index.ts"];',
    catcher: { test: report, title: defaults },
  },
  {
    id: "a directory without src/index.ts fails to import instead",
    file: "packages/host/src/plugin-dirs.ts",
    find: 'const required = ["package.json", "src/index.ts"];',
    replace: 'const required = ["package.json"];',
    catcher: { test: report, title: defaults },
  },
  {
    id: "a module that fails to import fails the boot",
    file: "packages/host/src/plugin-dirs.ts",
    find: "    Effect.catch((error) => Effect.succeed(brokenAt(dir, error))),\n",
    replace: "    Effect.tapError((error) => Effect.succeed(brokenAt(dir, error))),\n",
    catcher: { test: report, title: defaults },
  },
  {
    id: "an import failure loses its cause",
    file: "packages/host/src/plugin-dirs.ts",
    find: "`${messageOf(error)}${at(error)}`",
    replace: "`${at(error)}`",
    catcher: { test: report, title: defaults },
  },
  {
    id: "an import waits as long as its module takes",
    file: "packages/host/src/plugin-dirs.ts",
    find: "duration: deadline,",
    replace: "duration: Duration.infinity,",
    catcher: { test: dirs, title: "gives each import 1 minute" },
  },
  {
    id: "an import failure leaves out where the parser points",
    file: "packages/host/src/plugin-dirs.ts",
    find: "${at(error)}",
    replace: "",
    catcher: { test: dirs, title: "turns off a plugin whose module does not parse" },
  },
  {
    id: "an import failure keeps only the headline of a parse error that lists several",
    file: "packages/host/src/plugin-dirs.ts",
    find: "...Arr.map(error.errors, described)",
    replace: "",
    catcher: { test: dirs, title: "turns off a plugin whose module does not parse" },
  },
  {
    id: "an unusable plugin's id is not known",
    file: "packages/host/src/found-plugin.ts",
    find: 'found._tag === "Loaded" ? found.definition.api.id : found.id',
    replace: 'found._tag === "Loaded" ? found.definition.api.id : undefined',
    catcher: { test: conflict, title: sameId },
  },
  {
    id: "a path with a ? is imported",
    file: "packages/host/src/plugin-dirs.ts",
    find: 'file.includes("?")',
    replace: "false",
    catcher: { test: dirs, title: "turns off a plugin whose path has a ?" },
  },
  {
    id: "an import failure becomes text without a fallback",
    file: "packages/host/src/plugin-dirs.ts",
    find: "${textOf(error, importFailure)}",
    replace: "${importFailure(error)}",
    catcher: { test: thrown, title: textless },
  },
  {
    id: "a plugin directory may have any name",
    file: "packages/host/src/plugin-dirs.ts",
    find: "id === undefined || nameOf(id) === name",
    replace: "true",
    catcher: { test: dirs, title: misnamed },
  },
  {
    id: "a definition core cannot use skips the name check",
    file: "packages/host/src/plugin-dirs.ts",
    find: "id === undefined || nameOf(id) === name",
    replace: 'id === undefined || found._tag !== "Loaded" || nameOf(id) === name',
    catcher: { test: dirs, title: copiedUnusable },
  },
  {
    id: "a directory's import reports no boot step",
    file: "packages/host/src/plugin-dirs.ts",
    find: '  imports.onBootStep({ _tag: "ImportDirectory", dir }).pipe(\n',
    replace: "  Effect.void.pipe(\n",
    catcher: { test: dirs, title: skips },
  },
  {
    id: "a file in a plugin root reports an import step",
    file: "packages/host/src/plugin-dirs.ts",
    find: "  FileSystem.FileSystem.use((fs) => fs.stat(dir)).pipe(\n",
    replace:
      '  Effect.andThen(imports.onBootStep({ _tag: "ImportDirectory", dir }), FileSystem.FileSystem.use((fs) => fs.stat(dir))).pipe(\n',
    catcher: { test: dirs, title: skips },
  },
  {
    id: "the settings check reports no boot step",
    file: "packages/host/src/layer.ts",
    find: '      yield* onBootStep({ _tag: "CheckSettings" });\n',
    replace: "",
    catcher: { test: dirs, title: skips },
  },
  {
    id: "core gets no boot step reporter",
    file: "packages/host/src/layer.ts",
    find: "            onBootStep,\n",
    replace: "",
    catcher: { test: dirs, title: skips },
  },
  {
    id: "a boot step cannot be the settings check",
    file: "packages/host/src/boot-step.ts",
    find: '\n  | { readonly _tag: "CheckSettings" };',
    replace: ";",
    catcher: { typecheck: "packages/host" },
  },
  {
    id: "an import ignores the deadline the layer is given",
    file: "packages/host/src/plugin-dirs.ts",
    find: "loaded(dir, imports.deadline ?? defaultImportDeadline)",
    replace: "loaded(dir, defaultImportDeadline)",
    catcher: { test: "apps/cli/src/daemon-status.test.ts", title: twoHung },
  },
];
