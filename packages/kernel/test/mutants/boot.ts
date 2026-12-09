const requiresTest = "packages/kernel/src/requires.test.ts";
const setupTest = "packages/kernel/src/setup.test.ts";
const startedTest = "packages/kernel/src/started.test.ts";
const statusesTest = "packages/kernel/src/plugin-statuses.test.ts";

const setupOrder = "sets plugins up one at a time, each after the plugins it requires";
const cycleOff =
  "turns off before any setup every plugin on it, then the plugins that require them";
const cycleInto = "turns off a plugin that leads into a cycle with Requires, not RequiresCycle";
const cycleShortest = "names the shortest cycle through each plugin, the first by plugin name";
const requires = "turns off a plugin that requires one that is off or was not handed in";
const names = "turns off every plugin that shares its name with another";
const services = "gets the settings and the data directory the host handed over";
const callerless = "runs, with its finalizers and started handlers, without the caller's services";
const failed = "that fails turns its plugin off and closes its scope at once";
const timedOut = "that runs past 1 minute turns its plugin off and closes its scope";
const interrupted = "that runs past 1 minute is interrupted";
const table = "go into the action table under each action's name";
const mismatch = "turn the plugin off when they do not match its actions";
const readOnce = "are each read once, with their fields, and the table holds what was read";
const stopped =
  "turns off after every setup every plugin whose handlers order each other in a cycle on any hook";
const wildcard = "turns off every plugin in an order that before";
const slowStop =
  "gives a plugin it stops 1 minute to close, then goes on, and shutdown waits for it";
const unprintableFailure = "with an error that cannot be printed is handled like any other failure";
const messages = "says why a plugin is off, naming the plugins and the hook involved";

export default [
  {
    id: "kernel: setups run in the order the plugins were handed in",
    file: "packages/kernel/src/setup-order.ts",
    find: "  const left = plugins.filter((plugin) => !off.has(plugin)).toSorted(byName);",
    replace: "  const left = plugins.filter((plugin) => !off.has(plugin));",
    catcher: { test: requiresTest, title: setupOrder },
  },
  {
    id: "kernel: a setup runs before the setups of the plugins it requires",
    file: "packages/kernel/src/setup-order.ts",
    find: "  return { order: topoSort(left, required).order, off };",
    replace: "  return { order: topoSort(left, () => []).order, off };",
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
    id: "kernel: only one plugin on a requires cycle is turned off",
    file: "packages/kernel/src/setup-order.ts",
    find: "    if (cycle !== undefined)\n",
    replace:
      '    if (cycle !== undefined && ![...off.values()].some(({ _tag }) => _tag === "RequiresCycle"))\n',
    catcher: { test: requiresTest, title: cycleOff },
  },
  {
    id: "kernel: a plugin that requires itself is not on a cycle",
    file: "packages/kernel/src/topo-sort.ts",
    find: "        if (node === start) return path;",
    replace: "        if (node === start && path.length > 0) return path;",
    catcher: { test: requiresTest, title: cycleOff },
  },
  {
    id: "kernel: a requires cycle is a defect",
    file: "packages/kernel/src/boot.ts",
    find: "    for (const [plugin, reason] of early) yield* off(plugin, reason);",
    replace:
      '    for (const [plugin, reason] of early)\n      yield* reason._tag === "RequiresCycle" ? Effect.die("a requires cycle") : off(plugin, reason);',
    catcher: { test: requiresTest, title: cycleOff },
  },
  {
    id: "kernel: a plugin that requires one on a requires cycle still sets up",
    file: "packages/kernel/src/boot.ts",
    find: "      if (yield* offForRequires(plugin)) continue;\n",
    replace: "      yield* offForRequires(plugin);\n",
    catcher: { test: requiresTest, title: cycleOff },
  },
  {
    id: "kernel: a plugin that leads into a cycle is on it",
    file: "packages/kernel/src/topo-sort.ts",
    find: "nodes.filter((other) => reaches(node, other) && reaches(other, node))",
    replace: "nodes.filter((other) => reaches(other, node))",
    catcher: { test: requiresTest, title: cycleInto },
  },
  {
    id: "kernel: a cycle reason follows the order requires lists the plugins in",
    file: "packages/kernel/src/setup-order.ts",
    find: "left.filter((other) => plugin.requires.includes(other.name));",
    replace: "plugin.requires.flatMap((name) => left.filter((other) => other.name === name));",
    catcher: { test: requiresTest, title: cycleShortest },
  },
  {
    id: "kernel: a cycle reason names the first cycle a deep search meets",
    file: "packages/kernel/src/topo-sort.ts",
    find: "          next.push([...path, node]);",
    replace: "          next.unshift([...path, node]);",
    catcher: { test: requiresTest, title: cycleShortest },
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
    id: "kernel: a setup past its deadline is not interrupted",
    file: "packages/kernel/src/boot.ts",
    find: "            Effect.sync(() => fiber.interruptUnsafe()),",
    replace: "            Effect.void,",
    catcher: { test: setupTest, title: interrupted },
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
    file: "packages/kernel/src/printable.ts",
    find: "  try {\n    return String(thrown instanceof Error ? thrown.message : thrown);\n  } catch {\n    return unprintable;\n  }\n",
    replace: "  return String(thrown instanceof Error ? thrown.message : thrown);\n",
    catcher: { test: setupTest, title: mismatch },
  },
  {
    id: "kernel: a failure that cannot be printed is formatted as it is",
    file: "packages/kernel/src/printable.ts",
    find: "  Cause.fromReasons(cause.reasons.map(printableReason));",
    replace: "  cause;",
    catcher: { test: setupTest, title: unprintableFailure },
  },
  {
    id: "kernel: a setup failure that cannot be printed fails the boot",
    file: "packages/kernel/src/boot.ts",
    find: "  Cause.prettyErrors(printable(cause))",
    replace: "  Cause.prettyErrors(cause)",
    catcher: { test: setupTest, title: unprintableFailure },
  },
  {
    id: "kernel: a cleanup failure that cannot be printed stops the shutdown",
    file: "packages/kernel/src/boot.ts",
    find: "  Effect.logWarning(message, printable(cause))",
    replace: "  Effect.logWarning(message, cause)",
    catcher: { test: setupTest, title: unprintableFailure },
  },
  {
    id: "kernel: a started handler failure that cannot be printed fails the boot",
    file: "packages/kernel/src/run-hook.ts",
    find: "    printable(cause),",
    replace: "    cause,",
    catcher: { test: setupTest, title: unprintableFailure },
  },
  {
    id: "kernel: a printable failure is replaced",
    file: "packages/kernel/src/printable.ts",
    find: "    Cause.pretty(Cause.fromReasons([reason]));\n    return reason;",
    replace: "    return Cause.makeDieReason(unprintable);",
    catcher: { test: setupTest, title: failed },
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
    id: "kernel: a hook-order conflict is a defect",
    file: "packages/kernel/src/boot.ts",
    find: "        if (reason !== undefined) yield* off(plugin, reason);",
    replace: '        if (reason !== undefined) return yield* Effect.die("a hook-order conflict");',
    catcher: { test: startedTest, title: stopped },
  },
  {
    id: "kernel: a plugin keeps the last hook-order conflict it is in",
    file: "packages/kernel/src/boot.ts",
    find: "if (!turned.has(plugin)) turned.set(plugin, reason);",
    replace: "turned.set(plugin, reason);",
    catcher: { test: startedTest, title: wildcard },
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
    find: "      for (const plugin of order) if (isOn(plugin)) yield* offForRequires(plugin);\n      conflicts",
    replace: "      conflicts",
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
