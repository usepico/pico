const requiresTest = "packages/kernel/src/requires.test.ts";
const setupTest = "packages/kernel/src/setup.test.ts";
const startedTest = "packages/kernel/src/started.test.ts";
const statusesTest = "packages/kernel/src/plugin-statuses.test.ts";

const setupOrder = "sets plugins up one at a time, each after the plugins it requires";
const cycleDefect = "ends the boot with a defect before any setup when no plugin in it yields";
const cycleOff = "turns off before any setup each plugin in it that yields";
const requires = "turns off a plugin that requires one that is off or was not handed in";
const names = "turns off every plugin that shares its name with another";
const services = "gets the settings and the data directory the host handed over";
const callerless = "runs, with its finalizers and started handlers, without the caller's services";
const failed = "that fails turns its plugin off and closes its scope at once";
const timedOut = "that runs past 1 minute turns its plugin off and closes its scope";
const table = "go into the action table under each action's name";
const mismatch = "turn the plugin off when they do not match its actions";
const readOnce = "are each read once, with their fields, and the table holds what was read";
const stopped = "turns off after every setup the plugins that yield in a conflict on any hook";
const slowStop =
  "gives a plugin it stops 1 minute to close, then goes on, and shutdown waits for it";
const messages = "says why a plugin is off, naming the plugins and the hook involved";

export default [
  {
    id: "kernel: setups run in the order the plugins were handed in",
    file: "packages/kernel/src/setup-order.ts",
    find: "          .toSorted(byName)\n",
    replace: "",
    catcher: { test: requiresTest, title: setupOrder },
  },
  {
    id: "kernel: a setup runs before the setups of the plugins it requires",
    file: "packages/kernel/src/setup-order.ts",
    find: "        sorted.filter((other) => plugin.requires.includes(other.name)),",
    replace: "        [],",
    catcher: { test: requiresTest, title: setupOrder },
  },
  {
    id: "kernel: plugin scopes do not close at shutdown",
    file: "packages/kernel/src/boot.ts",
    find: "Effect.forEach(opened.toReversed(), (each) => cleanup(each, exit), { discard: true }),",
    replace: "Effect.void,",
    catcher: { test: requiresTest, title: setupOrder },
  },
  {
    id: "kernel: shutdown closes plugins in setup order",
    file: "packages/kernel/src/boot.ts",
    find: "Effect.forEach(opened.toReversed(),",
    replace: "Effect.forEach(opened,",
    catcher: { test: requiresTest, title: setupOrder },
  },
  {
    id: "kernel: a conflict among plugins that do not yield names no plugin",
    file: "packages/kernel/src/conflict.ts",
    find: "    ? Effect.die(new Error(conflict.defect))",
    replace: '    ? Effect.die(new Error("a conflict"))',
    catcher: { test: requiresTest, title: cycleDefect },
  },
  {
    id: "kernel: plugins that do not yield are turned off in a conflict",
    file: "packages/kernel/src/conflict.ts",
    find: "const yielding = [...new Set(conflict.plugins.filter(yields))];",
    replace: "const yielding = [...new Set(conflict.plugins)];",
    catcher: { test: requiresTest, title: cycleOff },
  },
  {
    id: "kernel: every plugin in a requires cycle yields",
    file: "packages/kernel/src/setup-order.ts",
    find: "(name) => left.get(name)?.yields === true",
    replace: "() => true",
    catcher: { test: requiresTest, title: cycleDefect },
  },
  {
    id: "kernel: a requires cycle includes the plugins that lead into it",
    file: "packages/kernel/src/topo-sort.ts",
    find: "  return node === undefined ? path : path.slice(path.indexOf(node));",
    replace: "  return path;",
    catcher: { test: requiresTest, title: cycleDefect },
  },
  {
    id: "kernel: RequiresCycle names the whole cycle",
    file: "packages/kernel/src/setup-order.ts",
    find: "plugins: [...cycle.slice(at + 1), ...cycle.slice(0, at)]",
    replace: "plugins: cycle",
    catcher: { test: requiresTest, title: cycleOff },
  },
  {
    id: "kernel: a plugin that requires one that is off still sets up",
    file: "packages/kernel/src/boot.ts",
    find: "      if (yield* offForRequires(plugin)) continue;\n",
    replace: "      yield* offForRequires(plugin);\n",
    catcher: { test: requiresTest, title: requires },
  },
  {
    id: "kernel: requiring pico/kernel is a missing plugin",
    file: "packages/kernel/src/boot.ts",
    find: "const on = (name: PluginName) => name === KernelApi.name || isOn(byName.get(name));",
    replace: "const on = (name: PluginName) => isOn(byName.get(name));",
    catcher: { test: requiresTest, title: requires },
  },
  {
    id: "kernel: a plugin named pico/kernel stays on",
    file: "packages/kernel/src/setup-order.ts",
    find: "      .filter(({ name }) => name === KernelApi.name || (counts.get(name) ?? 0) > 1)",
    replace: "      .filter(({ name }) => (counts.get(name) ?? 0) > 1)",
    catcher: { test: requiresTest, title: names },
  },
  {
    id: "kernel: two plugins with one name stay on",
    file: "packages/kernel/src/setup-order.ts",
    find: "(counts.get(name) ?? 0) > 1)",
    replace: "(counts.get(name) ?? 0) > 2)",
    catcher: { test: requiresTest, title: names },
  },
  {
    id: "kernel: the status table is in the order statuses were decided",
    file: "packages/kernel/src/boot.ts",
    find: "      .toSorted(([a], [b]) => a.index - b.index)\n",
    replace: "",
    catcher: { test: requiresTest, title: names },
  },
  {
    id: "kernel: a plugin's requires are not read",
    file: "packages/kernel/src/plugin.ts",
    find: "  requires: entry.definition.requires.map(({ name }) => name),",
    replace: "  requires: [],",
    catcher: { test: requiresTest, title: requires },
  },
  {
    id: "kernel: the host's data directory is ignored",
    file: "packages/kernel/src/boot.ts",
    find: "        pluginData(plugin.entry.dataDir),",
    replace: "        pluginData(`/data/${plugin.name}`),",
    catcher: { test: setupTest, title: services },
  },
  {
    id: "kernel: PluginData has no directory",
    file: "packages/kernel/src/plugin-data.ts",
    find: "PluginData.of({ dir })",
    replace: 'PluginData.of({ dir: "" })',
    catcher: { test: setupTest, title: services },
  },
  {
    id: "kernel: a setup sees the caller's services",
    file: "packages/kernel/src/boot.ts",
    find: "plugin.setup.pipe(Scope.provide(scope), withOwnServices(services))",
    replace: "plugin.setup.pipe(Scope.provide(scope), Effect.provide(services))",
    catcher: { test: setupTest, title: services },
  },
  {
    id: "kernel: plugin code sees every service of the caller",
    file: "packages/kernel/src/own-services.ts",
    find: "Context.merge(runtimeReferences(ambient), own)",
    replace: "Context.merge(ambient, own)",
    catcher: { test: setupTest, title: callerless },
  },
  {
    id: "kernel: plugin code runs on the default clock",
    file: "packages/kernel/src/own-services.ts",
    find: "  Clock.Clock,\n",
    replace: "",
    catcher: { test: setupTest, title: callerless },
  },
  {
    id: "kernel: plugin code logs to the default loggers",
    file: "packages/kernel/src/own-services.ts",
    find: "  References.CurrentLoggers,\n",
    replace: "",
    catcher: { test: setupTest, title: callerless },
  },
  {
    id: "kernel: a plugin's scope closes with the caller's services",
    file: "packages/kernel/src/boot.ts",
    find: "        withOwnServices(opened.services),\n",
    replace: "",
    catcher: { test: setupTest, title: callerless },
  },
  {
    id: "kernel: a setup gets other settings than the host's",
    file: "packages/kernel/src/plugin.ts",
    find: "entry.definition.setup(entry.settings as never)",
    replace: "entry.definition.setup(structuredClone(entry.settings) as never)",
    catcher: { test: setupTest, title: services },
  },
  {
    id: "kernel: a failed setup's scope closes at shutdown",
    file: "packages/kernel/src/boot.ts",
    find: '        yield* stop(own, exit, { _tag: "SetupFailed", message: messageOf(exit.cause) });',
    replace: '        yield* off(plugin, { _tag: "SetupFailed", message: messageOf(exit.cause) });',
    catcher: { test: setupTest, title: failed },
  },
  {
    id: "kernel: a setup has 2 minutes",
    file: "packages/kernel/src/boot.ts",
    find: "const setupTimeout = Duration.minutes(1);",
    replace: "const setupTimeout = Duration.minutes(2);",
    catcher: { test: setupTest, title: timedOut },
  },
  {
    id: "kernel: a setup that fails after its deadline is not logged",
    file: "packages/kernel/src/boot.ts",
    find: "            Exit.isFailure(late) && !Cause.hasInterruptsOnly(late.cause)",
    replace: "            false",
    catcher: { test: setupTest, title: timedOut },
  },
  {
    id: "kernel: shutdown does not wait for setups and scopes boot gave up on",
    file: "packages/kernel/src/boot.ts",
    find: "    yield* Effect.addFinalizer(() => FiberSet.awaitEmpty(lingering));\n",
    replace: "",
    catcher: { test: setupTest, title: timedOut },
  },
  {
    id: "kernel: setup handlers are not registered",
    file: "packages/kernel/src/boot.ts",
    find: "        actions.set(action.name, { action, handler, services });",
    replace: "        void action;",
    catcher: { test: setupTest, title: table },
  },
  {
    id: "kernel: a handler may carry any field",
    file: "packages/kernel/src/action-table.ts",
    find: "    if (field !== undefined) return excess([key, field]);\n",
    replace: "",
    catcher: { test: setupTest, title: mismatch },
  },
  {
    id: "kernel: a handler field that is not enumerable passes",
    file: "packages/kernel/src/action-table.ts",
    find: "Reflect.ownKeys(handler).find(",
    replace: "Object.keys(handler).find(",
    catcher: { test: setupTest, title: mismatch },
  },
  {
    id: "kernel: a setup result the kernel cannot read fails the boot",
    file: "packages/kernel/src/action-table.ts",
    find: "      catch: unreadable,",
    replace: "      catch: (error) => {\n        throw error;\n      },",
    catcher: { test: setupTest, title: mismatch },
  },
  {
    id: "kernel: a thrown value that cannot be printed fails the boot",
    file: "packages/kernel/src/action-table.ts",
    find: "  try {\n    return String(thrown instanceof Error ? thrown.message : thrown);\n  } catch {\n    return unprintable;\n  }\n",
    replace: "  return String(thrown instanceof Error ? thrown.message : thrown);\n",
    catcher: { test: setupTest, title: mismatch },
  },
  {
    id: "kernel: the table holds a handler read a second time",
    file: "packages/kernel/src/action-table.ts",
    find: "isObject(handler) ? fieldsOf(handler, handlerFields) : handler",
    replace: "isObject(handler) ? fieldsOf(Reflect.get(result, key), handlerFields) : handler",
    catcher: { test: setupTest, title: readOnce },
  },
  {
    id: "kernel: inherited handlers and fields are ignored",
    file: "packages/kernel/src/action-table.ts",
    find: "keys.filter((key) => Reflect.has(value, key))",
    replace: "keys.filter((key) => Object.hasOwn(value, key))",
    catcher: { test: setupTest, title: readOnce },
  },
  {
    id: "kernel: a handler's run is not checked",
    file: "packages/kernel/src/action-table.ts",
    find: '(run): run is Handler["run"] => typeof run === "function"',
    replace: '(run): run is Handler["run"] => run !== undefined',
    catcher: { test: setupTest, title: mismatch },
  },
  {
    id: "kernel: a handler's timeout is not checked",
    file: "packages/kernel/src/action-table.ts",
    find: '(timeout): timeout is NonNullable<Handler["timeout"]> => typeof timeout === "function"',
    replace: '(timeout): timeout is NonNullable<Handler["timeout"]> => timeout !== undefined',
    catcher: { test: setupTest, title: mismatch },
  },
  {
    id: "kernel: handlers that do not match keep the plugin on",
    file: "packages/kernel/src/boot.ts",
    find: "      if (Result.isFailure(handlers)) {",
    replace: "      if (Result.isFailure(handlers) && false) {",
    catcher: { test: setupTest, title: mismatch },
  },
  {
    id: "kernel: a plugin without actions must return handlers",
    file: "packages/kernel/src/action-table.ts",
    find: "  if (keys.length === 0) return Result.succeed([]);\n",
    replace: "",
    catcher: { test: requiresTest, title: requires },
  },
  {
    id: "kernel: the actions of a plugin stopped at boot stay in the table",
    file: "packages/kernel/src/boot.ts",
    find: "    for (const [name, { action }] of actions) if (!on(action.plugin)) actions.delete(name);\n",
    replace: "",
    catcher: { test: startedTest, title: stopped },
  },
  {
    id: "kernel: boot stops plugins in setup order",
    file: "packages/kernel/src/boot.ts",
    find: "    for (const stopping of setUp.toReversed()) {",
    replace: "    for (const stopping of setUp) {",
    catcher: { test: startedTest, title: stopped },
  },
  {
    id: "kernel: a plugin that requires one stopped at boot stays on",
    file: "packages/kernel/src/boot.ts",
    find: "      for (const plugin of order) if (isOn(plugin)) yield* offForRequires(plugin);\n",
    replace: "",
    catcher: { test: startedTest, title: stopped },
  },
  {
    id: "kernel: boot waits for a plugin it stops to close",
    file: "packages/kernel/src/boot.ts",
    find: "      if (Option.isNone(yield* Effect.timeoutOption(Fiber.await(closing), setupTimeout)))",
    replace: "      if (Option.isNone(yield* Effect.asSome(Fiber.await(closing))))",
    catcher: { test: startedTest, title: slowStop },
  },
  {
    id: "kernel: no boot step for a setup",
    file: "packages/kernel/src/boot.ts",
    find: '      yield* onBootStep({ _tag: "SetUp", plugin: plugin.name });\n',
    replace: "",
    catcher: { test: requiresTest, title: setupOrder },
  },
  {
    id: "kernel: no boot step for a stop",
    file: "packages/kernel/src/boot.ts",
    find: '      yield* onBootStep({ _tag: "Stop", plugin: plugin.name });\n',
    replace: "",
    catcher: { test: startedTest, title: stopped },
  },
  {
    id: "kernel: no boot step for the started hook",
    file: "packages/kernel/src/boot.ts",
    find: '    yield* onBootStep({ _tag: "Started" });\n',
    replace: "",
    catcher: { test: requiresTest, title: setupOrder },
  },
  {
    id: "kernel: the layer ignores onBootStep",
    file: "packages/kernel/src/layer.ts",
    find: "options.onBootStep ?? ignoreBootSteps",
    replace: "ignoreBootSteps",
    catcher: { test: requiresTest, title: setupOrder },
  },
  {
    id: "kernel: without onBootStep the boot fails",
    file: "packages/kernel/src/boot-step.ts",
    find: "export const ignoreBootSteps: OnBootStep = () => Effect.void;",
    replace: 'export const ignoreBootSteps: OnBootStep = () => Effect.die("a boot step");',
    catcher: { test: requiresTest, title: requires },
  },
  {
    id: "kernel: a duplicate name reads like another plugin's",
    file: "packages/kernel/src/plugin-statuses.ts",
    find: "      return reason.name === KernelApi.name\n",
    replace: "      return false\n",
    catcher: { test: statusesTest, title: messages },
  },
  {
    id: "kernel: Requires names only its first plugin",
    file: "packages/kernel/src/plugin-statuses.ts",
    find: '      return `it requires ${reason.plugins.join(" and ")}, which',
    replace: "      return `it requires ${reason.plugins[0]}, which",
    catcher: { test: statusesTest, title: messages },
  },
  {
    id: "kernel: HookOrder names no hook",
    file: "packages/kernel/src/plugin-statuses.ts",
    find: "      ? `its ${reason.hook} handlers`\n",
    replace: "      ? `its handlers`\n",
    catcher: { test: statusesTest, title: messages },
  },
];
