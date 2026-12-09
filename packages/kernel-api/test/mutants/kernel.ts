const actionCallTest = "packages/kernel-api/src/action-call.test.ts";
const pluginTest = "packages/kernel-api/src/plugin.test.ts";
const accepted = "packages/kernel-api/test/types/accepted.type-test.ts";
const kernel = "packages/kernel-api/test/types/kernel.type-test.ts";
const specs = "packages/kernel-api/test/types/specs.type-test.ts";

export default [
  {
    id: "kernel-api: (kernel, instance) a Kernel instance's call carries no Uses<pico/kernel>",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  ) => Effect.Effect<Outcome, E, Uses<typeof kernelName & PluginName>>;",
    replace: "  ) => Effect.Effect<Outcome, E>;",
    catcher: {
      typecheck: kernel,
      line: [
        "// @ts-expect-error kernel in run: serviceOption, then call",
        "// @ts-expect-error kernel in a hook handler: serviceOption, then call",
        "// @ts-expect-error settled: a call by name without the captured context",
      ],
    },
  },
  {
    id: "kernel-api: (kernel, instance) a Kernel instance's subscribe carries no Uses<pico/kernel>",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  ) => Stream.Stream<Schema.Json, ActionFailed, Uses<typeof kernelName & PluginName>>;",
    replace: "  ) => Stream.Stream<Schema.Json, ActionFailed>;",
    catcher: {
      typecheck: kernel,
      line: "// @ts-expect-error kernel in a stream handler: serviceOption, then subscribe",
    },
  },
  {
    id: "kernel-api: (kernel, instance) a Kernel instance's catalog carries no Uses<pico/kernel>",
    file: "packages/kernel-api/src/kernel.ts",
    find: "    never,\n    Uses<typeof kernelName & PluginName>\n  >;",
    replace: "    never\n  >;",
    catcher: { typecheck: accepted, line: "export const catalogNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (kernel, granted) a handler reaches Kernel without requiring pico/kernel",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  | ([Extract<Allowed, KernelName>] extends [never] ? never : Kernel);",
    replace: "  | Kernel;",
    catcher: { typecheck: kernel, line: "// @ts-expect-error kernel in run: the Kernel service" },
  },
  {
    id: "kernel-api: (kernel, granted) a handler never reaches Kernel, even when it requires pico/kernel",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  | ([Extract<Allowed, KernelName>] extends [never] ? never : Kernel);",
    replace: "  | never;",
    catcher: { typecheck: accepted, line: "    Effect.gen(function* callsByName() {" },
  },
  {
    id: "kernel-api: (kernel, lift) a hook handler's Kernel stays out of setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  | (Kernel extends R ? Uses<typeof kernelName & PluginName> : never);",
    replace: "  | never;",
    catcher: {
      typecheck: kernel,
      line: [
        "// @ts-expect-error kernel in a hook handler: the Kernel service",
        "// @ts-expect-error kernel in an action-call handler: the Kernel service",
        "// @ts-expect-error kernel in a started handler: the Kernel service",
      ],
    },
  },
  {
    id: "kernel-api: (kernel, lift) a hook handler's Kernel reaches setup's R as the service",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  | Exclude<R, HandlerServices | Kernel>",
    replace: "  | Exclude<R, HandlerServices>",
    catcher: {
      typecheck: accepted,
      line: "export const kernelInHookHandlerPassesUses: Types.Equals<",
    },
  },
  {
    id: "kernel-api: (kernel, hook needs) a hook handler cannot use Kernel",
    file: "packages/kernel-api/src/hooks.ts",
    find: "type HandlerNeeds = HandlerServices | Kernel | Uses<string>;",
    replace: "type HandlerNeeds = HandlerServices | Uses<string>;",
    catcher: {
      typecheck: accepted,
      line: "export const kernelInHookHandlerPassesUses: Types.Equals<",
    },
  },
  {
    id: "kernel-api: (services) handlers reach Kernel without requiring pico/kernel [HandlerServices takes Kernel]",
    file: "packages/kernel-api/src/handler-services.ts",
    find: "export type HandlerServices = PluginData | Hooks | Actions;",
    replace:
      'export type HandlerServices = PluginData | Hooks | Actions | import("./kernel.ts").Kernel;',
    catcher: { typecheck: kernel, line: "// @ts-expect-error kernel in run: the Kernel service" },
  },
  {
    id: "kernel-api: (setup, Kernel required) a setup that requires pico/kernel reaches Kernel",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope | Uses<Allowed>>;",
    replace:
      "  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope | Granted<Allowed>>;",
    catcher: {
      typecheck: kernel,
      line: "// @ts-expect-error setup: requiring pico/kernel, a call by name",
    },
  },
  {
    id: "kernel-api: (reserved) Plugin.define takes the kernel's name",
    file: "packages/kernel-api/src/plugin.ts",
    find: '      ? { readonly name: Invalid<"a name other than pico/kernel, which the kernel holds"> }',
    replace: "      ? unknown",
    catcher: {
      typecheck: kernel,
      line: [
        "// @ts-expect-error reserved name: KernelApi",
        "// @ts-expect-error reserved name: an api built with pico/kernel",
      ],
    },
  },
  {
    id: "kernel-api: (reserved) Plugin.define builds a definition for pico/kernel",
    file: "packages/kernel-api/src/plugin.ts",
    find: "    if (api.name === kernelName)",
    replace: "    if (api.name === `${kernelName}s`)",
    catcher: { test: pluginTest, title: "refuses the kernel's own name" },
  },
  {
    id: "kernel-api: (shared key) an action and a hook may share a key [type]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "      readonly hooks?: H & KeyCheck<H> & SharedKeyCheck<NoInfer<A>, NoInfer<H>>;",
    replace: "      readonly hooks?: H & KeyCheck<H>;",
    catcher: { typecheck: specs, line: "// @ts-expect-error shared key" },
  },
  {
    id: "kernel-api: (shared key) Plugin.api binds an action and a hook with one key",
    file: "packages/kernel-api/src/plugin.ts",
    find: "    if (shared !== undefined)",
    replace: "    if (shared === `${plugin}`)",
    catcher: { test: pluginTest, title: "rejects an action and a hook with the same key" },
  },
  {
    id: "kernel-api: (started) pico/kernel/started carries a value",
    file: "packages/kernel-api/src/kernel.ts",
    find: "      value: Schema.Void,",
    replace: "      value: Schema.String,",
    catcher: { typecheck: accepted, line: "export const startedValueIsVoid: Types.Equals<" },
  },
  {
    id: "kernel-api: (kernel name) the kernel's hooks belong to another plugin",
    file: "packages/kernel-api/src/names.ts",
    find: 'export const kernelName = "pico/kernel";',
    replace: 'export const kernelName = "pico/core";',
    catcher: { test: pluginTest, title: "names each action and each hook" },
  },
  {
    id: "kernel-api: (action-call) a decision cannot block",
    file: "packages/kernel-api/src/action-call.ts",
    find: '  Schema.TaggedStruct("Block", { message: Schema.String }),',
    replace: '  Schema.TaggedStruct("Continue", { input: Schema.Json }),',
    catcher: { test: actionCallTest, title: "carries the call and a decision" },
  },
  {
    id: "kernel-api: (action-call) a frame's caller may be any string",
    file: "packages/kernel-api/src/call.ts",
    find: "const FrameSchema = Schema.Struct({ id: CallId, action: ActionName, by: PluginName });",
    replace:
      'const FrameSchema = Schema.Struct({ id: CallId, action: ActionName, by: Schema.String.pipe(Schema.brand("PluginName")) });',
    catcher: { test: actionCallTest, title: "takes a plugin name as the caller" },
  },
  {
    id: "kernel-api: (action-call) a call may come without its chain",
    file: "packages/kernel-api/src/call.ts",
    find: "  chain: Schema.Array(FrameSchema),",
    replace: "  chain: Schema.UndefinedOr(Schema.Array(FrameSchema)),",
    catcher: {
      test: actionCallTest,
      title: "rejects a decision that neither continues nor blocks",
    },
  },
];
