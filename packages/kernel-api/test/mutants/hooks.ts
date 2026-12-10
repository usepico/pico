const accepted = "packages/kernel-api/test/types/accepted.type-test.ts";
const handlers = "packages/kernel-api/test/types/handlers.type-test.ts";
const specs = "packages/kernel-api/test/types/specs.type-test.ts";
const pluginTest = "packages/kernel-api/src/plugin.test.ts";

export default [
  {
    id: "kernel-api: (hook spec) Hook.define takes a spec without a description",
    file: "packages/kernel-api/src/hooks.ts",
    find: "type HookSpec = UnboundHook<unknown>;",
    replace:
      'type HookSpec = Omit<UnboundHook<unknown>, "description"> & { readonly description?: string };',
    also: [
      {
        find: "    description: spec.description,\n    value: spec.value,",
        replace: '    description: spec.description ?? "",\n    value: spec.value,',
      },
    ],
    catcher: { typecheck: specs, line: "// @ts-expect-error hook spec: no description" },
  },
  {
    id: "kernel-api: (hook spec) Hook.define takes a field no hook spec has",
    file: "packages/kernel-api/src/hooks.ts",
    find: "(spec: S & FieldCheck<S>)",
    replace: "(spec: S)",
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
    find: "plugin, description, value },",
    replace: 'plugin, description: "", value },',
    catcher: { test: pluginTest, title: "binds each hook to its plugin with the description" },
  },
  {
    id: "kernel-api: (hook def) Plugin.api drops a hook's value",
    file: "packages/kernel-api/src/plugin.ts",
    find: "plugin, description, value },",
    replace: "plugin, description, value: Schema.Unknown },",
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
