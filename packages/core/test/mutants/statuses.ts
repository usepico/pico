const load = "packages/core/src/load.ts";
const statuses = "packages/core/src/plugin-statuses.test.ts";
const failed = "turns a plugin Off when its setup fails or dies";
const timeout = "gives a setup 1 minute";
const dropped = "drops what an Off plugin registered";
const requires = "turns Off each plugin that requires an Off plugin";
const warnings = "logs one warning per Off plugin";
const cleanup = "keeps loading when the cleanup of a failed setup dies";

export default [
  {
    id: "a failed setup's scope stays open until the layer closes",
    file: load,
    find: "        closed(scope, exit).pipe(\n",
    replace: "        Effect.void.pipe(\n",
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
    find: "    return statuses;\n",
    replace: "    return new Map();\n",
    catcher: { test: statuses, title: failed },
  },
  {
    id: "the setup timeout is 30 seconds",
    file: load,
    find: "const setupTimeout = Duration.minutes(1);",
    replace: "const setupTimeout = Duration.seconds(30);",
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
    find: "registrations.splice(0).filter(({ owner }) => on(owner))",
    replace: "registrations.splice(0).filter(() => true)",
    catcher: { test: statuses, title: dropped },
  },
  {
    id: "a plugin whose requirement is Off sets up",
    file: load,
    find: "if (Arr.isReadonlyArrayNonEmpty(notOn))",
    replace: "if (false)",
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
    find: 'reason.plugins.join(" and ")',
    replace: 'reason.plugins.join(", ")',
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
    find: "registrations.splice(0).filter(({ owner }) => on(owner))",
    replace: "registrations.splice(0).filter(() => false)",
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
    find: "Exit.interrupt()",
    replace: "Exit.void",
    catcher: { test: statuses, title: timeout },
  },
  {
    id: "a timed-out setup keeps running",
    file: load,
    find: "        fiber.interruptUnsafe();\n",
    replace: "",
    catcher: { test: statuses, title: timeout },
  },
  {
    id: "the setup deadline waits for the setup to stop",
    file: load,
    find: "        fiber.interruptUnsafe();\n",
    replace: "        yield* Fiber.interrupt(fiber);\n",
    catcher: {
      test: statuses,
      title: "gives up at 1 minute on a setup that cannot be interrupted",
    },
  },
  {
    id: "an interrupted layer build leaves its setup running",
    file: load,
    find: "        Effect.onInterrupt(() => Effect.sync(() => fiber.interruptUnsafe())),\n",
    replace: "",
    catcher: { test: statuses, title: "when the layer build is interrupted" },
  },
  {
    id: "a dying cleanup of a failed setup fails the layer",
    file: load,
    find: "Effect.catchDefect((defect) =>",
    replace: "Effect.tapDefect((defect) =>",
    catcher: { test: statuses, title: cleanup },
  },
  {
    id: "a dying cleanup is logged below Warn",
    file: load,
    find: "Effect.logWarning(`the cleanup of ${plugin} failed`, defect)",
    replace: "Effect.logDebug(`the cleanup of ${plugin} failed`, defect)",
    catcher: { test: statuses, title: cleanup },
  },
];
