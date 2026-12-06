const load = "packages/core/src/load.ts";
const statuses = "packages/core/src/plugin-statuses.test.ts";
const failed = "turns a plugin Off when its setup fails or dies";
const timeout = "gives a setup 1 minute";
const dropped = "drops what an Off plugin registered";
const requires = "turns Off each plugin that requires an Off plugin";
const warnings = "logs one warning per Off plugin";
const cleanup = "keeps loading when the cleanup of a failed setup dies";
const late = "warns naming the plugin when a setup it gave up on at the deadline fails later";
const pauses = "wherever the scheduler pauses the load";
const shutdown = "waits at shutdown, before it closes pico.db, for the cleanup of a failed setup";
const interrupted = "keeps pico.db open until a setup that ignores interruption ends";

export default [
  {
    id: "a failed setup's scope stays open until the layer closes",
    file: load,
    find: "      closed(scope, exit).pipe(\n",
    replace: "      Effect.void.pipe(\n",
    catcher: { test: "packages/core/src/load.test.ts", title: "as soon as its setup fails" },
  },
  {
    id: "a failed setup's reason loses its message",
    file: load,
    find: ".map((error) => error.message)",
    replace: ".map((error) => error.name)",
    catcher: { test: statuses, title: failed },
  },
  {
    id: "a setup that succeeds is not On",
    file: load,
    find: '      statuses.set(plugin.id, { _tag: "On" });\n',
    replace: "",
    catcher: { test: statuses, title: failed },
  },
  {
    id: "the layer outputs no statuses",
    file: load,
    find: "    return { statuses, started, state };\n",
    replace: "    return { statuses: new Map(), started, state };\n",
    catcher: { test: statuses, title: failed },
  },
  {
    id: "the setup timeout is 30 seconds",
    file: load,
    find: "const defaultSetupTimeout = Duration.minutes(1);",
    replace: "const defaultSetupTimeout = Duration.seconds(30);",
    catcher: { test: statuses, title: timeout },
  },
  {
    id: "a timed-out setup's reason names no duration",
    file: load,
    find: "          after: setupTimeout,\n",
    replace: "          after: Duration.zero,\n",
    catcher: { test: statuses, title: timeout },
  },
  {
    id: "an Off plugin's action.call handlers decide calls",
    file: "packages/core/src/startup.ts",
    find: "registrations.filter(({ owner }) => on(owner))",
    replace: "registrations.filter(() => true)",
    catcher: { test: statuses, title: dropped },
  },
  {
    id: "a plugin whose requirement is Off sets up",
    file: load,
    find: "return Arr.isReadonlyArrayNonEmpty(notOn)",
    replace: "return false",
    catcher: { test: statuses, title: requires },
  },
  {
    id: "a plugin whose requirement is not enabled sets up",
    file: load,
    find: "plugin.requires.filter((id) => !on(id))",
    replace: 'plugin.requires.filter((id) => statuses.get(id)?._tag === "Off")',
    catcher: { test: statuses, title: "turns Off a plugin whose requirement is not enabled" },
  },
  {
    id: "Requires names every requirement",
    file: load,
    find: '{ _tag: "Requires", plugins: notOn }',
    replace: '{ _tag: "Requires", plugins: plugin.requires }',
    catcher: { test: statuses, title: requires },
  },
  {
    id: "an Off optional dependency turns its dependent Off",
    file: load,
    find: "const notOn = plugin.requires.filter(",
    replace: "const notOn = [...plugin.declared].filter(",
    catcher: { test: statuses, title: requires },
  },
  {
    id: "an Off plugin is logged below Warn",
    file: load,
    find: "Effect.logWarning(`${plugin} is off: ${offMessage(reason)}`)",
    replace: "Effect.logDebug(`${plugin} is off: ${offMessage(reason)}`)",
    catcher: { test: statuses, title: warnings },
  },
  {
    id: "a SetupFailed warning leaves out the failure",
    file: "packages/core/src/plugin-statuses.ts",
    find: "`its setup failed: ${reason.message}`",
    replace: '"its setup failed"',
    catcher: { test: statuses, title: warnings },
  },
  {
    id: "a SetupTimedOut warning leaves out the time",
    file: "packages/core/src/plugin-statuses.ts",
    find: "`its setup ran longer than ${Duration.format(reason.after)}`",
    replace: '"its setup ran too long"',
    catcher: { test: statuses, title: timeout },
  },
  {
    id: "a Requires warning lists its plugins with commas",
    file: "packages/core/src/plugin-statuses.ts",
    find: '`it requires ${reason.plugins.join(" and ")}',
    replace: '`it requires ${reason.plugins.join(", ")}',
    catcher: { test: statuses, title: warnings },
  },
  {
    id: "a Requires warning always says is",
    file: "packages/core/src/plugin-statuses.ts",
    find: 'reason.plugins.length === 1 ? "is" : "are"',
    replace: '"is"',
    catcher: { test: statuses, title: warnings },
  },
  {
    id: "an On plugin's action.call handlers are dropped",
    file: "packages/core/src/startup.ts",
    find: "registrations.filter(({ owner }) => on(owner))",
    replace: "registrations.filter(() => false)",
    catcher: { test: "packages/core/src/action-call.test.ts", title: "the first Block wins" },
  },
  {
    id: "a setup gets its plugin's handler services",
    file: load,
    find: "withOwnServices(setupServices)",
    replace: "withOwnServices(Context.merge(setupServices, services))",
    catcher: { test: statuses, title: "reaches past its types for Actions or Sessions" },
  },
  {
    id: "a timed-out setup's scope closes with Success",
    file: load,
    find: "stop(plugin.id, own, Exit.interrupt(), {",
    replace: "stop(plugin.id, own, Exit.void, {",
    catcher: { test: statuses, title: timeout },
  },
  {
    id: "a timed-out setup keeps running",
    file: load,
    find: "        (fiber) => Effect.sync(() => fiber.interruptUnsafe()),\n",
    replace: "        () => Effect.void,\n",
    catcher: { test: statuses, title: timeout },
  },
  {
    id: "the setup deadline waits for the setup to stop",
    file: load,
    find: "        (fiber) => Effect.sync(() => fiber.interruptUnsafe()),\n",
    replace: "        (fiber) => Fiber.interrupt(fiber),\n",
    catcher: {
      test: statuses,
      title: "gives up at 1 minute on a setup that cannot be interrupted",
    },
  },
  {
    id: "an interrupted layer build leaves its setup running",
    file: load,
    find: "        (fiber) => Effect.sync(() => fiber.interruptUnsafe()),\n",
    replace:
      "        (fiber, exit) => (Exit.isSuccess(exit) ? Effect.sync(() => fiber.interruptUnsafe()) : Effect.void),\n",
    catcher: { test: statuses, title: pauses },
  },
  {
    id: "a setup is forked a step before the release that interrupts it is in place",
    file: load,
    find: "Effect.acquireUseRelease(",
    replace:
      "((acquire: Effect.Effect<Fiber.Fiber<unknown, unknown>>, use: (fiber: Fiber.Fiber<unknown, unknown>) => Effect.Effect<never>, release: (fiber: Fiber.Fiber<unknown, unknown>) => Effect.Effect<void>) => Effect.flatMap(acquire, (fiber) => Effect.onExit(use(fiber), () => release(fiber))))(",
    catcher: { test: statuses, title: pauses },
  },
  {
    id: "a timed-out setup is interrupted a step after the load handles its deadline",
    file: load,
    find: "        (fiber) => Effect.sync(() => fiber.interruptUnsafe()),\n",
    replace:
      "        (fiber, exit) => (Exit.isSuccess(exit) ? Effect.void : Effect.sync(() => fiber.interruptUnsafe())),\n",
    also: [
      {
        find: "      if (Option.isNone(ended)) {\n",
        replace: "      if (Option.isNone(ended)) {\n        fiber.interruptUnsafe();\n",
      },
    ],
    catcher: { test: statuses, title: "right after the deadline" },
  },
  {
    id: "a setup inherits the uninterruptible step that forks it",
    file: load,
    find: "FiberSet.run(lingering, effect, { startImmediately: false })",
    replace:
      'Effect.tap(Effect.forkDetach(effect, { uninterruptible: "inherit" }), (fiber) => Effect.sync(() => FiberSet.addUnsafe(lingering, fiber)))',
    catcher: { test: statuses, title: pauses },
  },
  {
    id: "a cleanup warning keeps only the first defect, and a finalizer's interruption escapes it",
    file: load,
    find: "Effect.catchCause((cause) => warn(plugin, `the cleanup of ${plugin} failed`, cause))",
    replace:
      "Effect.catchDefect((defect) => warn(plugin, `the cleanup of ${plugin} failed`, Cause.die(defect)))",
    catcher: { test: statuses, title: cleanup },
  },
  {
    id: "a failed cleanup is logged below Warn",
    file: load,
    find: "  Effect.logWarning(message, cause).pipe(Effect.annotateLogs({ plugin }));",
    replace: "  Effect.logDebug(message, cause).pipe(Effect.annotateLogs({ plugin }));",
    catcher: { test: statuses, title: cleanup },
  },
  {
    id: "the load waits for the cleanup of a plugin that ends Off",
    file: load,
    find: "detached(cleanup(plugin, scope, exit))",
    replace: "Effect.asVoid(cleanup(plugin, scope, exit))",
    catcher: { test: statuses, title: "moves on without waiting for the cleanup" },
  },
  {
    id: "a setup that fails after its deadline goes unreported",
    file: load,
    find: "              ? warn(plugin.id, `the setup of ${plugin.id} failed after its deadline`, late.cause)",
    replace: "              ? Effect.void",
    catcher: { test: statuses, title: late },
  },
  {
    id: "the interruption of a setup given up on at its deadline is reported",
    file: load,
    find: "Exit.isFailure(late) && !Cause.hasInterruptsOnly(late.cause)",
    replace: "Exit.isFailure(late)",
    catcher: { test: statuses, title: timeout },
  },
  {
    id: "the layer provides an empty status table",
    file: "packages/core/src/plugin-statuses.ts",
    find: "): Context.Context<PluginStatuses> => Context.make(PluginStatuses, statuses);",
    replace: "): Context.Context<PluginStatuses> => Context.make(PluginStatuses, new Map());",
    catcher: { test: statuses, title: failed },
  },
  {
    id: "shutdown leaves the cleanup of a plugin that ends Off running",
    file: load,
    find: "Effect.asVoid(FiberSet.run(lingering, effect))",
    replace: "Effect.asVoid(Effect.forkDetach(effect, { startImmediately: true }))",
    catcher: { test: statuses, title: shutdown },
  },
  {
    id: "shutdown interrupts the cleanup of a plugin that ends Off",
    file: load,
    find: "    yield* Effect.addFinalizer(() => FiberSet.awaitEmpty(lingering));\n",
    replace: "",
    catcher: { test: statuses, title: shutdown },
  },
  {
    id: "shutdown leaves a setup it gave up on running",
    file: load,
    find: "FiberSet.run(lingering, effect, { startImmediately: false })",
    replace: "Effect.forkDetach(effect)",
    catcher: { test: statuses, title: interrupted },
  },
];
