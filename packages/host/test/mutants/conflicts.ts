const conflict = "packages/host/src/plugin-conflict.test.ts";
const plan = "packages/host/src/plan.ts";
const clash = "packages/host/src/plugin-conflict.ts";
const builtinId = "boots with a directory plugin that has a builtin's id turned off";
const brokenId = "keeps Broken for a directory that did not load and has a builtin's id";
const builtinName = "boots with a directory plugin that would start with the name of a builtin";
const defect = "dies of a defect, naming each place";
const wire = "apps/daemon/src/exit-code.test.ts";
const listed = "is not reached when a plugin directory has the id or the name of a builtin";
const layer = "packages/host/src/layer.ts";
const stolen = "boots with a directory plugin that defines an action of a builtin or of the host";

export default [
  {
    id: "a clash names the plugin it turns off among the others",
    file: clash,
    find: "group.filter((other) => other !== plugin)",
    replace: "group",
    catcher: { test: conflict, title: builtinId },
  },
  {
    id: "plugins share a name only when they share an id",
    file: "packages/host/src/plugin-name.ts",
    find: 'export const nameOf = (id: PluginId) => id.slice(id.indexOf("/") + 1);',
    replace: "export const nameOf = (id: PluginId) => id;",
    catcher: { test: conflict, title: builtinName },
  },
  {
    id: "a directory plugin that clashes with one builtin is a defect",
    file: clash,
    find: '_tag !== "Directory").length > 1',
    replace: '_tag !== "Directory").length > 0',
    catcher: { test: conflict, title: builtinId },
  },
  {
    id: "the plugins of the host and the builtins may share an id or a name",
    file: clash,
    find: "if (undecided !== undefined) {",
    replace: "if (false) {",
    catcher: { test: conflict, title: defect },
  },
  {
    id: "a defect names the host by a directory it does not have",
    file: clash,
    find: '(plugin._tag === "Host" ? "the host" : placeOf(plugin))',
    replace: '(plugin._tag === "Host" ? "pico" : placeOf(plugin))',
    catcher: { test: conflict, title: defect },
  },
  {
    id: "a directory plugin with a duplicate id goes by its table",
    file: plan,
    find: "const duplicate = lost(duplicates, source, definition.api.id);",
    replace: "const duplicate = undefined;",
    catcher: { test: conflict, title: builtinId },
  },
  {
    id: "a directory plugin with a duplicate id that its table turns off reads as Disabled",
    file: plan,
    find: "  return duplicate === undefined\n    ? settled(source, definition, tables.get(definition.api.id))\n    : Effect.succeed(duplicate);",
    replace:
      '  return Effect.map(settled(source, definition, tables.get(definition.api.id)), (plan) =>\n    plan._tag === "Off" || duplicate === undefined ? plan : duplicate,\n  );',
    catcher: { test: conflict, title: builtinId },
  },
  {
    id: "a broken directory with a builtin's id reads as a duplicate",
    file: plan,
    find: '  if (found._tag !== "Loaded")\n    return Effect.succeed({',
    replace:
      '  const shadowed = found.source._tag === "Directory" ? duplicates.get(found.source.dir) : undefined;\n  if (found._tag !== "Loaded" && shadowed !== undefined)\n    return Effect.succeed({ _tag: "Off", source: found.source, reason: shadowed });\n  if (found._tag !== "Loaded")\n    return Effect.succeed({',
    catcher: { test: conflict, title: brokenId },
  },
  {
    id: "plugins_list leaves out the name two plugins share",
    file: "packages/host/src/api/plugin-report.ts",
    find: '  Schema.TaggedStruct("SharedName", {\n    name: Schema.String,\n',
    replace: '  Schema.TaggedStruct("SharedName", {\n',
    catcher: { test: wire, title: listed },
  },
  {
    id: "a builtin yields in a conflict core finds",
    file: layer,
    find: '                yields: source._tag === "Directory",',
    replace: "                yields: true,",
    catcher: { test: conflict, title: stolen },
  },
  {
    id: "a directory plugin does not yield in a conflict core finds",
    file: layer,
    find: '                yields: source._tag === "Directory",',
    replace: "                yields: false,",
    catcher: { test: conflict, title: stolen },
  },
  {
    id: "the host's plugins yield in a conflict core finds",
    file: layer,
    find: "{ definition: pluginsPlugin(shared, booted), settings: {}, yields: false }",
    replace: "{ definition: pluginsPlugin(shared, booted), settings: {}, yields: true }",
    catcher: { test: conflict, title: stolen },
  },
  {
    id: "a directory plugin that defines a builtin's action stops the daemon",
    file: layer,
    find: '                yields: source._tag === "Directory",',
    replace: "                yields: false,",
    catcher: {
      test: "apps/daemon/src/exit-code.test.ts",
      title: "is not reached when a plugin directory defines an action of a builtin",
    },
  },
  {
    id: "plugins_list cannot carry a DuplicateAction reason",
    file: "packages/host/src/api/plugin-report.ts",
    find: '  Schema.TaggedStruct("DuplicateAction", { action: ActionName, plugins: Schema.Array(PluginId) }),\n',
    replace: "",
    catcher: { test: conflict, title: stolen },
  },
  {
    id: "a conflict among builtins and the host's plugins is a config error, so the daemon exits 78",
    file: layer,
    find: "          }),\n        ),\n      );\n    }),\n  );\n",
    replace:
      "          }).pipe(\n            Layer.tapCause((cause) =>\n              Cause.hasDies(cause)\n                ? Effect.fail(new BadConfig({ file: home.picoToml, problem: Cause.pretty(cause) }))\n                : Effect.void,\n            ),\n          ),\n        ),\n      );\n    }),\n  );\n",
    also: [
      {
        find: 'import { picoToml } from "./api/pico-toml.ts";\n',
        replace:
          'import { BadConfig, picoToml } from "./api/pico-toml.ts";\nimport * as Cause from "effect/Cause";\n',
      },
    ],
    catcher: {
      test: conflict,
      title: "dies of a defect when builtins and the host's plugins conflict among themselves",
    },
  },
];
