const accepted = "packages/kernel-api/test/types/accepted.type-test.ts";
const handlers = "packages/kernel-api/test/types/handlers.type-test.ts";
const specs = "packages/kernel-api/test/types/specs.type-test.ts";
const pluginTest = "packages/kernel-api/src/plugin.test.ts";
const hooksTest = "packages/kernel-api/src/hooks.test.ts";

export default [
  {
    id: "kernel-api: (hook spec) Hook.define takes a spec without onFailure",
    file: "packages/kernel-api/src/hooks.ts",
    find: "type HookSpec = UnboundHook<unknown>;",
    replace:
      'type HookSpec = Omit<UnboundHook<unknown>, "onFailure"> & { readonly onFailure?: OnFailure };',
    catcher: { typecheck: specs, line: "// @ts-expect-error hook spec: no onFailure" },
  },
  {
    id: "kernel-api: (hook spec) Hook.define takes any string as onFailure",
    file: "packages/kernel-api/src/hooks.ts",
    find: "type HookSpec = UnboundHook<unknown>;",
    replace:
      'type HookSpec = Omit<UnboundHook<unknown>, "onFailure"> & { readonly onFailure: string };',
    catcher: {
      typecheck: specs,
      line: "// @ts-expect-error hook spec: onFailure neither skip nor fail",
    },
  },
  {
    id: "kernel-api: (hook spec) Hook.define takes a spec without onFailure at runtime",
    file: "packages/kernel-api/src/hooks.ts",
    find: "    if (!policies.includes(spec.onFailure)) {",
    replace: "    if (false) {",
    catcher: { test: hooksTest, title: "refuses a spec whose onFailure is missing" },
  },
  {
    id: "kernel-api: (hook spec) Hook.define takes an unknown onFailure at runtime",
    file: "packages/kernel-api/src/hooks.ts",
    find: "    if (!policies.includes(spec.onFailure)) {",
    replace: "    if (spec.onFailure === undefined) {",
    catcher: { test: hooksTest, title: "refuses a spec whose onFailure is missing" },
  },
  {
    id: "kernel-api: (hook spec) Hook.define drops onFailure",
    file: "packages/kernel-api/src/hooks.ts",
    find: "value: spec.value, onFailure: spec.onFailure };",
    replace: 'value: spec.value, onFailure: "skip" as const };',
    catcher: { test: hooksTest, title: "refuses a spec whose onFailure is missing" },
  },
  {
    id: "kernel-api: (hook def) Plugin.api drops a hook's onFailure",
    file: "packages/kernel-api/src/plugin.ts",
    find: "            value,\n            onFailure,\n",
    replace: '            value,\n            onFailure: "skip",\n',
    catcher: { test: pluginTest, title: "binds each hook to its plugin with the description" },
  },
  {
    id: "kernel-api: (hook def) a bound hook forgets its onFailure [type]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "      ? HookDef<V, `${Name}/${K}`, F>",
    replace: "      ? HookDef<V, `${Name}/${K}`>",
    catcher: { typecheck: accepted, line: "export const hookPolicies: Types.Equals<" },
  },
  {
    id: "kernel-api: (run) Hooks.run on a skip hook can fail",
    file: "packages/kernel-api/src/hooks.ts",
    find: 'type RunError<F extends OnFailure> = F extends "fail" ? HookFailed : never;',
    replace: "type RunError<F extends OnFailure> = HookFailed;",
    catcher: { typecheck: accepted, line: "export const skipHookRunCannotFail" },
  },
  {
    id: "kernel-api: (run) Hooks.run on a fail hook cannot fail",
    file: "packages/kernel-api/src/hooks.ts",
    find: 'type RunError<F extends OnFailure> = F extends "fail" ? HookFailed : never;',
    replace: "type RunError<F extends OnFailure> = never;",
    catcher: {
      typecheck: handlers,
      line: '// @ts-expect-error handler error: HookFailed from a "fail" hook',
    },
  },
  {
    id: "kernel-api: (HookFailed) its hook is any string",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  { hook: HookName, plugin: PluginName, message: Schema.String },",
    replace: "  { hook: Schema.String, plugin: PluginName, message: Schema.String },",
    catcher: { test: hooksTest, title: "rejects a hook name that is not" },
  },
  {
    id: "kernel-api: (HookFailed) a hook name may have two segments",
    file: "packages/kernel-api/src/names.ts",
    find: "export const HookName = Schema.String.check(\n  Schema.isPattern(new RegExp(`^${kebab}/${kebab}/${kebab}$`), {",
    replace:
      "export const HookName = Schema.String.check(\n  Schema.isPattern(new RegExp(`^${kebab}/${kebab}(?:/${kebab})?$`), {",
    catcher: { test: hooksTest, title: "rejects a hook name that is not" },
  },
  {
    id: "kernel-api: (HookFailed) it names no plugin [type]",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  { hook: HookName, plugin: PluginName, message: Schema.String },",
    replace: "  { hook: HookName, message: Schema.String },",
    catcher: { typecheck: accepted, line: "export const hookFailedFields: Types.Equals<" },
  },
  {
    id: "kernel-api: (hook spec) Hook.define takes a spec without a description",
    file: "packages/kernel-api/src/hooks.ts",
    find: "type HookSpec = UnboundHook<unknown>;",
    replace:
      'type HookSpec = Omit<UnboundHook<unknown>, "description"> & { readonly description?: string };',
    also: [
      {
        find: "    return { description: spec.description, value: spec.value,",
        replace: '    return { description: spec.description ?? "", value: spec.value,',
      },
    ],
    catcher: { typecheck: specs, line: "// @ts-expect-error hook spec: no description" },
  },
  {
    id: "kernel-api: (hook spec) Hook.define takes a field no hook spec has",
    file: "packages/kernel-api/src/hooks.ts",
    find: "    spec: S & FieldCheck<S>,",
    replace: "    spec: S,",
    catcher: { typecheck: specs, line: "// @ts-expect-error hook spec: an extra field" },
  },
  {
    id: "kernel-api: (hook def) a bound hook has no description [type]",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  readonly plugin: PluginName;\n  readonly description: string;\n",
    replace: "  readonly plugin: PluginName;\n",
    catcher: {
      typecheck: accepted,
      line: "export const hookDescription: string = Caller.hooks.text.description;",
    },
  },
  {
    id: "kernel-api: (hook def) Plugin.api drops a hook's description",
    file: "packages/kernel-api/src/plugin.ts",
    find: "            description,\n            value,\n",
    replace: '            description: "",\n            value,\n',
    catcher: { test: pluginTest, title: "binds each hook to its plugin with the description" },
  },
  {
    id: "kernel-api: (hook def) Plugin.api drops a hook's value",
    file: "packages/kernel-api/src/plugin.ts",
    find: "            description,\n            value,\n",
    replace: "            description,\n            value: Schema.Unknown,\n",
    catcher: { test: pluginTest, title: "binds each hook to its plugin with the description" },
  },
  {
    id: "kernel-api: (kernel hooks) pico/kernel/started may run more than once",
    file: "packages/kernel-api/src/kernel.ts",
    find: "Runs once, after every plugin's setup has returned.",
    replace: "Runs after each plugin's setup returns.",
    catcher: { test: pluginTest, title: "describes pico/kernel/started with the rules" },
  },
  {
    id: "kernel-api: (kernel hooks) pico/kernel/started says long work runs in the handler",
    file: "packages/kernel-api/src/kernel.ts",
    find: "so fork long work into the setup's scope instead of running it in the handler.",
    replace: "so run long work in the handler.",
    catcher: { test: pluginTest, title: "describes pico/kernel/started with the rules" },
  },
  {
    id: "kernel-api: (kernel hooks) pico/kernel/action-call runs later handlers after a Block",
    file: "packages/kernel-api/src/kernel.ts",
    find: "Once a handler returns Block, no later handler runs.",
    replace: "Once a handler returns Block, later handlers still run.",
    catcher: { test: pluginTest, title: "describes pico/kernel/action-call with the rules" },
  },
  {
    id: "kernel-api: (kernel hooks) pico/kernel/action-call uses a handler's changes to the call",
    file: "packages/kernel-api/src/kernel.ts",
    find: "The call is frozen, and a call a handler returns is ignored.",
    replace: "Changes a handler makes to the call are used.",
    catcher: { test: pluginTest, title: "describes pico/kernel/action-call with the rules" },
  },
  {
    id: "kernel-api: (kernel hooks) pico/kernel/action-call skips a handler that fails",
    file: "packages/kernel-api/src/kernel.ts",
    find: "or returns a value this schema rejects denies the call too.",
    replace: "or returns a value this schema rejects is skipped, and the call goes on.",
    catcher: { test: pluginTest, title: "describes pico/kernel/action-call with the rules" },
  },
  {
    id: "kernel-api: (kernel hooks) pico/kernel/action-call runs a handler's calls as roots",
    file: "packages/kernel-api/src/kernel.ts",
    find: "A call a handler makes runs under the parent of the call it checks, or as a root when that call has no parent.",
    replace: "A call a handler makes runs as a root.",
    catcher: { test: pluginTest, title: "describes pico/kernel/action-call with the rules" },
  },
  {
    id: "kernel-api: (kernel hooks) pico/kernel/action-call runs the calling plugin's own handlers",
    file: "packages/kernel-api/src/kernel.ts",
    find: "The handlers of the plugin that makes the call do not run for it.",
    replace: "The handlers of the plugin that makes the call run for it too.",
    catcher: { test: pluginTest, title: "describes pico/kernel/action-call with the rules" },
  },
  {
    id: "kernel-api: (handler fields) a handler takes any field [no handler field check]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "      Result & ExtraCheck<Api, Result> & HandlerCheck<Api, Result>",
    replace: "      Result & ExtraCheck<Api, Result>",
    catcher: {
      typecheck: handlers,
      line: [
        "// @ts-expect-error handler field: render",
        "// @ts-expect-error stream handler field: render",
      ],
    },
  },
  {
    id: "kernel-api: (render) render comes back on handlers [HandlerCheck allows render]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '          F in Exclude<HandlerFields<Result, K>, "run" | "timeout">',
    replace: '          F in Exclude<HandlerFields<Result, K>, "run" | "timeout" | "render">',
    also: [
      {
        file: "packages/kernel-api/src/action.ts",
        find: "  ) => Effect.Effect<OutputOf<D>, ActionFailed, HandlerServices | R>;\n",
        replace:
          "  ) => Effect.Effect<OutputOf<D>, ActionFailed, HandlerServices | R>;\n  readonly render?: (output: OutputOf<D>) => string;\n",
      },
    ],
    catcher: { typecheck: handlers, line: "// @ts-expect-error handler field: render" },
  },
  {
    id: "kernel-api: (render) render comes back on CatalogEntry",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  readonly stream: boolean;\n}",
    replace: "  readonly stream: boolean;\n  readonly render?: (output: Schema.Json) => string;\n}",
    catcher: { typecheck: accepted, line: "export const catalogEntryIsData: Types.Equals<" },
  },
];
