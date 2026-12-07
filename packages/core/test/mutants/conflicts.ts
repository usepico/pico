const conflict = "packages/core/src/conflict.ts";
const load = "packages/core/src/load.ts";
const statuses = "packages/core/src/plugin-statuses.ts";
const loadTest = "packages/core/src/load.test.ts";
const conflictTest = "packages/core/src/conflict.test.ts";
const beforeSetup = "turns off before any setup each plugin that yields";
const cycle = "turns off only the plugins that yield in a cycle";
const forced = "settles first each conflict a plugin that does not yield is part of";
const stops = "stops each plugin a conflict turns off after its setup";
const bounded = "gives the stop of a plugin turned off after its setup 1 minute";
const logged = "is logged with a warning that names the conflict and the other plugins in it";
const status = "apps/cli/src/daemon-status.test.ts";
const slowThenHung =
  "comes up when the last setup is slow and the plugin a conflict then turns off";

export default [
  {
    id: "a claim that one plugin that does not yield is part of ends the boot",
    file: conflict,
    find: "      return kept.length > 1;",
    replace: "      return kept.length > 0;",
    catcher: { test: loadTest, title: beforeSetup },
  },
  {
    id: "builtins that define one action name are turned off instead of ending the boot",
    file: conflict,
    find: "      return kept.length > 1;",
    replace: "      return false;",
    catcher: {
      test: "packages/host/src/plugin-conflict.test.ts",
      title: "dies of a defect when builtins and the host's plugins conflict among themselves",
    },
  },
  {
    id: "builtins in a requires cycle are turned off instead of ending the boot",
    file: conflict,
    find: "      return kept.length === conflict.plugins.length;",
    replace: "      return false;",
    catcher: {
      test: "packages/host/src/plugin-conflict.test.ts",
      title: "dies of a defect when builtins and the host's plugins conflict among themselves",
    },
  },
  {
    id: "an order that one plugin that yields is part of ends the boot",
    file: conflict,
    find: "      return kept.length === conflict.plugins.length;",
    replace: "      return kept.length > 0;",
    catcher: { test: loadTest, title: cycle },
  },
  {
    id: "a conflict turns off only the first plugin that yields in it",
    file: conflict,
    find: "[...new Set(conflict.plugins.filter(yields))].map(",
    replace: "[...new Set(conflict.plugins.filter(yields))].slice(0, 1).map(",
    catcher: { test: loadTest, title: beforeSetup },
  },
  {
    id: "a conflict names the plugin itself among the others",
    file: conflict,
    find: "[...new Set(plugins)].filter((other) => other !== plugin);",
    replace: "[...new Set(plugins)];",
    catcher: { test: loadTest, title: beforeSetup },
  },
  {
    id: "claims are settled by name alone",
    file: conflict,
    find: "`${claimants.every(yields) ? 1 : 0}${name}`",
    replace: "`${name}`",
    catcher: { test: loadTest, title: forced },
  },
  {
    id: "a requires cycle names the others in id order",
    file: "packages/core/src/plugin-set.ts",
    find: "plugins: [...cycle.slice(at + 1), ...cycle.slice(0, at)]",
    replace: "plugins: cycle.filter((other) => other !== plugin).toSorted()",
    catcher: { test: loadTest, title: beforeSetup },
  },
  {
    id: "an action name's defect names its first plugin twice",
    file: "packages/core/src/plugin-set.ts",
    find: "`${action} is defined by both ${first} and ${second}`",
    replace: "`${action} is defined by both ${first} and ${first}`",
    catcher: { test: loadTest, title: "ends with a defect before any setup runs" },
  },
  {
    id: "the plugins a conflict turns off before their setups get no status",
    file: load,
    find: "    for (const [plugin, reason] of early) yield* off(plugin, reason);\n",
    replace: "",
    catcher: { test: loadTest, title: beforeSetup },
  },
  {
    id: "a plugin turned off after its setup leaves on the plugins that require it",
    file: load,
    find: "      for (const plugin of order) if (on(plugin.id)) yield* offForRequires(plugin);\n",
    replace: "",
    catcher: { test: conflictTest, title: stops },
  },
  {
    id: "a plugin turned off after its setup keeps its actions",
    file: load,
    find: "    for (const [name, entry] of registry) if (!on(entry.action.plugin)) registry.delete(name);\n",
    replace: "",
    catcher: { test: conflictTest, title: stops },
  },
  {
    id: "a plugin turned off after its setup is never stopped",
    file: load,
    find: "FiberSet.run(lingering, cleanup(id, scope, Exit.interrupt()))",
    replace: "FiberSet.run(lingering, Effect.void)",
    catcher: { test: conflictTest, title: stops },
  },
  {
    id: "the plugins turned off after their setups stop in setup order",
    file: load,
    find: "for (const { id, scope } of setUp.toReversed())",
    replace: "for (const { id, scope } of setUp)",
    catcher: { test: conflictTest, title: stops },
  },
  {
    id: "a stop reports no boot step",
    file: load,
    find: '      yield* boot.onBootStep({ _tag: "Stop", plugin: id });\n',
    replace: "",
    catcher: { test: conflictTest, title: stops },
  },
  {
    id: "a stop's progress line never pushes the supervisor's ready deadline",
    file: load,
    find: '      yield* boot.onBootStep({ _tag: "Stop", plugin: id });\n',
    replace: "",
    catcher: { test: status, title: slowThenHung },
  },
  {
    id: "a stop waits for its plugin's cleanup without a limit",
    file: load,
    find: "Effect.timeoutOption(Fiber.await(closing), setupTimeout)",
    replace: "Effect.map(Fiber.await(closing), Option.some)",
    catcher: { test: conflictTest, title: bounded },
  },
  {
    id: "a daemon waits without a limit for a plugin's cleanup that never ends",
    file: load,
    find: "Effect.timeoutOption(Fiber.await(closing), setupTimeout)",
    replace: "Effect.map(Fiber.await(closing), Option.some)",
    catcher: { test: status, title: slowThenHung },
  },
  {
    id: "a stop past its limit goes unlogged",
    file: load,
    find: "the boot goes on without waiting for it`",
    replace: "`",
    catcher: { test: conflictTest, title: bounded },
  },
  {
    id: "a DuplicateAction warning leaves out the action",
    file: statuses,
    find: '`it defines the action ${reason.action}, ${also(reason.plugins, "define")}`',
    replace: '`it defines an action, ${also(reason.plugins, "define")}`',
    catcher: { test: conflictTest, title: logged },
  },
  {
    id: "a warning about two other plugins uses the verb for one",
    file: statuses,
    find: "plugins.length === 1 ? `${verb}s` : verb",
    replace: "`${verb}s`",
    catcher: { test: conflictTest, title: logged },
  },
  {
    id: "a DuplicateAction warning about a plugin alone names other plugins",
    file: statuses,
    find: "`it defines the action ${reason.action} more than once`",
    replace: "`it defines the action ${reason.action}, which  also defines`",
    catcher: { test: conflictTest, title: logged },
  },
  {
    id: "a RequiresCycle warning leaves out the way back",
    file: statuses,
    find: '`it requires ${reason.plugins.join(", which requires ")}, which requires it`',
    replace: '`it requires ${reason.plugins.join(", which requires ")}`',
    catcher: { test: conflictTest, title: logged },
  },
  {
    id: "a plugin that requires itself reads as one in a longer cycle",
    file: statuses,
    find: '        ? "it requires itself"',
    replace: '        ? "it requires , which requires it"',
    catcher: { test: conflictTest, title: logged },
  },
  {
    id: "a DuplicateProvider warning leaves out the provider",
    file: statuses,
    find: '`it registers the provider ${reason.provider}, ${also(reason.plugins, "register")}`',
    replace: '`it registers a provider, ${also(reason.plugins, "register")}`',
    catcher: { test: conflictTest, title: logged },
  },
  {
    id: "a DuplicateProvider warning about a plugin alone leaves out the provider",
    file: statuses,
    find: "`it registers the provider ${reason.provider} more than once`",
    replace: '"it registers a provider more than once"',
    catcher: { test: conflictTest, title: logged },
  },
  {
    id: "a HookOrder warning leaves out the other plugins",
    file: statuses,
    find: '`its ${reason.hook} handlers and those of ${reason.plugins.join(" and ")}`',
    replace: "`its ${reason.hook} handlers`",
    catcher: { test: conflictTest, title: logged },
  },
  {
    id: "a HookOrder cycle reads as a wildcard contradiction",
    file: statuses,
    find: '  return reason.conflict === "cycle"\n',
    replace: "  return false\n",
    catcher: { test: conflictTest, title: logged },
  },
  {
    id: "a HookOrder wildcard contradiction reads as a cycle",
    file: statuses,
    find: '  return reason.conflict === "cycle"\n',
    replace: "  return true\n",
    catcher: { test: conflictTest, title: bounded },
  },
  {
    id: "the core plugins lose whether they yield",
    file: "packages/core/src/plugin.ts",
    find: "    yields,\n",
    replace: "    yields: false,\n",
    catcher: { test: loadTest, title: beforeSetup },
  },
  {
    id: "core reports no step for a stop",
    file: "packages/core/src/boot-step.ts",
    find: '  | { readonly _tag: "Stop"; readonly plugin: PluginId }\n',
    replace: "",
    catcher: { typecheck: "packages/core" },
  },
  {
    id: "the core layer's errors leave out a pico.db too new for it",
    file: "packages/core/src/layer.ts",
    find: "  DatabaseTooNew | SqlError.SqlError | Migrator.MigrationError,",
    replace: "  SqlError.SqlError | Migrator.MigrationError,",
    catcher: { typecheck: "packages/core" },
  },
];
