const load = "packages/core/src/load.ts";
const statuses = "packages/core/src/plugin-statuses.test.ts";
const failed = "turns a plugin Off when its setup fails or dies";
const timeout = "gives a setup 1 minute";
const dropped = "drops what an Off plugin registered";
const requires = "turns Off each plugin that requires an Off plugin";
const warnings = "logs one warning per Off plugin";

export default [
  {
    id: "a failed setup's scope stays open until the layer closes",
    file: load,
    find: "        yield* Scope.close(own, exit);\n",
    replace: "",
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
    find: '{ _tag: "SetupTimedOut", after: setupTimeout }',
    replace: '{ _tag: "SetupTimedOut", after: Duration.zero }',
    catcher: { test: statuses, title: timeout },
  },
  {
    id: "an action.call registration applies before its plugin's setup succeeds",
    file: load,
    find: "hooksFor(plugin.id, register, () => services)",
    replace: "hooksFor(plugin.id, startup.register, () => services)",
    catcher: { test: statuses, title: dropped },
  },
  {
    id: "an On plugin's registrations from its setup are dropped",
    file: load,
    find: "      yield* Effect.forEach(held, startup.register);\n",
    replace: "",
    catcher: { test: "packages/core/src/action-call.test.ts", title: "the first Block wins" },
  },
  {
    id: "find offers an Off plugin's actions",
    file: "packages/core/src/actions.ts",
    find: '          state.statuses.get(action.plugin)?._tag !== "Off"\n',
    replace: "          true\n",
    catcher: { test: statuses, title: dropped },
  },
  {
    id: "find offers only plugins that are already On",
    file: "packages/core/src/actions.ts",
    find: 'state.statuses.get(action.plugin)?._tag !== "Off"',
    replace: 'state.statuses.get(action.plugin)?._tag === "On"',
    catcher: {
      test: statuses,
      title: "lets find offer an optional plugin whose setup has not run",
    },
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
    find: 'statuses.get(id)?._tag !== "On"',
    replace: 'statuses.get(id)?._tag === "Off"',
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
];
