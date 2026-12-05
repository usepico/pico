const report = "packages/host/src/boot-report.test.ts";
const toml = "packages/host/src/pico-toml.test.ts";
const defaults = "boots a home without pico.toml or state";
const disabled = "never sets up a plugin whose table in pico.toml says enabled = false";
const bad = "turns a plugin off with a message naming the field its settings get wrong";
const decoded = "gives setup the settings the plugin's schema decoded from its table";
const plan = "packages/host/src/plan.test.ts";
const offByDefault = "keeps a plugin that is off by default off";
const turnedOn = "starts a plugin that is off by default when its table says enabled = true";
const offByConfig = "says pico.toml turned off a plugin that is off by default";
const unreadable =
  "turns off with BadSettings a plugin that is off by default when pico.toml's switch";

export default [
  {
    id: "core gets each started plugin's raw table",
    file: "packages/host/src/plan.ts",
    find: "settings: result.success",
    replace: "settings",
    catcher: { test: report, title: decoded },
  },
  {
    id: "enabled reaches the settings schema",
    file: "packages/host/src/plan.ts",
    find: '.filter(([key]) => key !== "enabled")',
    replace: ".filter(() => true)",
    catcher: { test: report, title: decoded },
  },
  {
    id: "enabled = false is ignored",
    file: "packages/host/src/plan.ts",
    find: "enabled ?? definition.defaultEnabled",
    replace: "enabled === true || definition.defaultEnabled",
    catcher: { test: report, title: disabled },
  },
  {
    id: "bad settings win over enabled = false",
    file: "packages/host/src/plan.ts",
    find: '    if (!(enabled ?? definition.defaultEnabled))\n      return yield* off({ _tag: "Disabled", by: enabled === false ? "Config" : "Default" });\n    const result = yield* decoded(definition.settings, settings);\n    if (Result.isFailure(result)) return yield* bad(result.failure);\n',
    replace:
      '    const result = yield* decoded(definition.settings, settings);\n    if (Result.isFailure(result)) return yield* bad(result.failure);\n    if (!(enabled ?? definition.defaultEnabled))\n      return yield* off({ _tag: "Disabled", by: enabled === false ? "Config" : "Default" });\n',
    catcher: { test: report, title: disabled },
  },
  {
    id: "enabled may be any value",
    file: "packages/host/src/plan.ts",
    find: "enabled: Schema.optionalKey(Schema.Boolean)",
    replace: "enabled: Schema.optionalKey(Schema.Unknown)",
    catcher: { test: report, title: bad },
  },
  {
    id: "settings may carry fields their schema does not declare",
    file: "packages/host/src/plan.ts",
    find: 'onExcessProperty: "error"',
    replace: 'onExcessProperty: "ignore"',
    catcher: { test: report, title: bad },
  },
  {
    id: "settings that fail their schema start the plugin",
    file: "packages/host/src/plan.ts",
    find: "Result.fail(messageOf(exit.cause))",
    replace: "Result.succeed(settings)",
    catcher: { test: report, title: bad },
  },
  {
    id: "a plugin without settings accepts any table",
    file: "packages/host/src/plan.ts",
    find: "keys.length === 0",
    replace: "true",
    catcher: { test: report, title: bad },
  },
  {
    id: "a plugin entry that is not a table reads as an empty table",
    file: "packages/host/src/plan.ts",
    find: "if (table !== undefined && !isTable(table))",
    replace: "if (false)",
    catcher: {
      test: toml,
      title: "turns a plugin off when its entry under plugins is not a table",
    },
  },
  {
    id: "an unusable plugin's reason loses its message",
    file: "packages/host/src/plan.ts",
    find: 'reason: { _tag: "Broken", message: found.message }',
    replace: 'reason: { _tag: "Broken", message: "" }',
    catcher: { test: report, title: defaults },
  },
  {
    id: "an unusable plugin's row loses its id",
    file: "packages/host/src/plan.ts",
    find: "        ...(found.id === undefined ? {} : { id: found.id }),\n",
    replace: "",
    catcher: {
      test: "packages/host/src/plugin-dirs.test.ts",
      title: "turns off a copy of a plugin whose default export core cannot use",
    },
  },
  {
    id: "a plugin's default is ignored",
    file: "packages/host/src/plan.ts",
    find: "enabled ?? definition.defaultEnabled",
    replace: "enabled ?? true",
    catcher: { test: plan, title: offByDefault },
  },
  {
    id: "a plugin that is off by default is handed to core, so what requires it starts",
    file: "packages/host/src/plan.ts",
    find: "enabled ?? definition.defaultEnabled",
    replace: "enabled ?? true",
    catcher: {
      test: plan,
      title: "turns off a plugin that requires a plugin that is off by default",
    },
  },
  {
    id: "enabled = true cannot turn on a plugin that is off by default",
    file: "packages/host/src/plan.ts",
    find: "enabled ?? definition.defaultEnabled",
    replace: "enabled !== false && definition.defaultEnabled",
    catcher: { test: plan, title: turnedOn },
  },
  {
    id: "a table with settings turns on a plugin that is off by default",
    file: "packages/host/src/plan.ts",
    find: "enabled ?? definition.defaultEnabled",
    replace: "enabled ?? (table !== undefined || definition.defaultEnabled)",
    catcher: { test: plan, title: offByDefault },
  },
  {
    id: "Disabled names the other source",
    file: "packages/host/src/plan.ts",
    find: 'by: enabled === false ? "Config" : "Default"',
    replace: 'by: enabled === false ? "Default" : "Config"',
    catcher: { test: report, title: disabled },
  },
  {
    id: "enabled = false on a plugin that is off by default reads as its default",
    file: "packages/host/src/plan.ts",
    find: 'by: enabled === false ? "Config" : "Default"',
    replace: 'by: enabled === false && definition.defaultEnabled ? "Config" : "Default"',
    catcher: { test: plan, title: offByConfig },
  },
  {
    id: "Disabled does not say why",
    file: "packages/host/src/plan.ts",
    find: '_tag: "Disabled", by: enabled === false ? "Config" : "Default"',
    replace: '_tag: "Disabled"',
    catcher: { test: plan, title: offByDefault },
  },
  {
    id: "a plugin that is off by default stays off by default when pico.toml's switch for it cannot be read",
    file: "packages/host/src/plan.ts",
    find: '  const bad = (message: string) => off({ _tag: "BadSettings", message });\n',
    replace:
      '  const bad = (message: string) => off({ _tag: "BadSettings", message });\n  if (!definition.defaultEnabled && !(isTable(table) && typeof table["enabled"] === "boolean"))\n    return off({ _tag: "Disabled", by: "Default" });\n',
    catcher: { test: plan, title: unreadable },
  },
  {
    id: "a plugin that is off logs a warning",
    file: "packages/host/src/plan.ts",
    find: '      return yield* off({ _tag: "Disabled", by: enabled === false ? "Config" : "Default" });\n',
    replace:
      '      return yield* Effect.andThen(\n        Effect.logWarning(`${definition.api.id} is off`),\n        off({ _tag: "Disabled", by: enabled === false ? "Config" : "Default" }),\n      );\n',
    catcher: { test: plan, title: offByDefault },
  },
];
