const misuses = "packages/kernel-api/test/requires-misuses.ts";
const general = "packages/kernel-api/test/misuses.ts";
const examples = "packages/kernel-api/test/examples.ts";
const plugin = "packages/kernel-api/src/plugin.test.ts";
const actionCall = "packages/kernel-api/src/action-call.test.ts";

const kernelLine = (position: string, use: string) =>
  `// @ts-expect-error (kernel, ${position}, ${use})`;
const hookPositions = ["Hooks.on", "action-call", "started"];

export default [
  {
    id: "kernel-api: (kernel, instance) a Kernel instance's call carries no Uses<pico/kernel>",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  ) => Effect.Effect<Outcome, E, Uses<typeof kernelId & PluginId>>;",
    replace: "  ) => Effect.Effect<Outcome, E>;",
    catcher: {
      typecheck: misuses,
      line: [kernelLine("handler", "serviceOption"), kernelLine("Hooks.on", "serviceOption")],
    },
  },
  {
    id: "kernel-api: (kernel, instance) a Kernel instance's subscribe carries no Uses<pico/kernel>",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  ) => Stream.Stream<Schema.Json, ActionFailed, Uses<typeof kernelId & PluginId>>;",
    replace: "  ) => Stream.Stream<Schema.Json, ActionFailed>;",
    catcher: { typecheck: misuses, line: kernelLine("stream", "serviceOption") },
  },
  {
    id: "kernel-api: (kernel, instance) a Kernel instance's catalog carries no Uses<pico/kernel>",
    file: "packages/kernel-api/src/kernel.ts",
    find: "    never,\n    Uses<typeof kernelId & PluginId>\n  >;",
    replace: "    never\n  >;",
    catcher: { typecheck: examples, line: "export const catalogUses: Types.Equals<" },
  },
  {
    id: "kernel-api: (kernel, granted) a handler reaches Kernel without requiring pico/kernel",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  | ([Extract<Allowed, KernelId>] extends [never] ? never : Kernel);",
    replace: "  | Kernel;",
    catcher: { typecheck: misuses, line: kernelLine("handler", "Kernel instance") },
  },
  {
    id: "kernel-api: (kernel, granted) a handler never reaches Kernel, even when it requires pico/kernel",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  | ([Extract<Allowed, KernelId>] extends [never] ? never : Kernel);",
    replace: "  | never;",
    catcher: { typecheck: examples, line: "    Effect.gen(function* setupModel() {" },
  },
  {
    id: "kernel-api: (kernel, lift) a hook handler's Kernel stays out of setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  | (Kernel extends R ? Uses<typeof kernelId & PluginId> : never);",
    replace: "  | never;",
    catcher: {
      typecheck: misuses,
      line: hookPositions.map((position) => kernelLine(position, "Kernel instance")),
    },
  },
  {
    id: "kernel-api: (kernel, lift) a hook handler's Kernel reaches setup's R as the service",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  | Exclude<R, HandlerServices | Kernel>",
    replace: "  | Exclude<R, HandlerServices>",
    catcher: { typecheck: examples, line: "export const kernelListenerNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (kernel, hook needs) a hook handler cannot use Kernel",
    file: "packages/kernel-api/src/hooks.ts",
    find: "type HandlerNeeds = HandlerServices | Kernel | Uses<string>;",
    replace: "type HandlerNeeds = HandlerServices | Uses<string>;",
    catcher: { typecheck: examples, line: "export const kernelListenerNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (services) handlers reach Kernel without requiring pico/kernel [HandlerServices takes Kernel]",
    file: "packages/kernel-api/src/handler-services.ts",
    find: "export type HandlerServices = PluginData | Hooks | Actions;",
    replace:
      'export type HandlerServices = PluginData | Hooks | Actions | import("./kernel.ts").Kernel;',
    catcher: { typecheck: misuses, line: kernelLine("handler", "Kernel instance") },
  },
  {
    id: "kernel-api: (setup, Kernel required) a setup that requires pico/kernel reaches Kernel",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope | Uses<Allowed>>;",
    replace:
      "  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope | Granted<Allowed>>;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (setup, Kernel required) a setup cannot call by name, even when it requires pico/kernel",
    },
  },
  {
    id: "kernel-api: (reserved) Plugin.define takes the kernel's id",
    file: "packages/kernel-api/src/plugin.ts",
    find: '      ? { readonly id: Invalid<"an id other than pico/kernel, which the kernel holds"> }',
    replace: "      ? unknown",
    catcher: {
      typecheck: general,
      line: [
        "// @ts-expect-error (reserved) pico/kernel is the kernel's own plugin, which no plugin defines",
        "// @ts-expect-error (reserved, api) a plugin cannot take the kernel's id either",
      ],
    },
  },
  {
    id: "kernel-api: (reserved) Plugin.define builds a definition for pico/kernel",
    file: "packages/kernel-api/src/plugin.ts",
    find: "    if (api.id === kernelId)",
    replace: "    if (api.id === `${kernelId}s`)",
    catcher: { test: plugin, title: "refuses the kernel's own id" },
  },
  {
    id: "kernel-api: (shared key) an action and a hook may share a key [type]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "      readonly hooks?: H & KeyCheck<H> & SharedKeyCheck<NoInfer<A>, NoInfer<H>>;",
    replace: "      readonly hooks?: H & KeyCheck<H>;",
    catcher: {
      typecheck: general,
      line: "// @ts-expect-error (shared key) an action and a hook of one plugin cannot share a key",
    },
  },
  {
    id: "kernel-api: (shared key) Plugin.api binds an action and a hook with one key",
    file: "packages/kernel-api/src/plugin.ts",
    find: "    if (shared !== undefined)",
    replace: "    if (shared === `${plugin}`)",
    catcher: { test: plugin, title: "rejects an action and a hook with the same key" },
  },
  {
    id: "kernel-api: (started) pico/kernel/started carries a value",
    file: "packages/kernel-api/src/kernel.ts",
    find: "started: Hook.define(Schema.Void)",
    replace: "started: Hook.define(Schema.String)",
    catcher: { typecheck: examples, line: "export const startedTakesNothing: Types.Equals<" },
  },
  {
    id: "kernel-api: (kernel id) the kernel's hooks belong to another plugin",
    file: "packages/kernel-api/src/ids.ts",
    find: 'export const kernelId = "pico/kernel";',
    replace: 'export const kernelId = "pico/core";',
    catcher: { test: plugin, title: "names each action and each hook" },
  },
  {
    id: "kernel-api: (action-call) a decision cannot block",
    file: "packages/kernel-api/src/action-call.ts",
    find: '  Schema.TaggedStruct("Block", { message: Schema.String }),',
    replace: '  Schema.TaggedStruct("Continue", { input: Schema.Json }),',
    catcher: { test: actionCall, title: "carries the call and a decision" },
  },
  {
    id: "kernel-api: (action-call) a call may come without its chain",
    file: "packages/kernel-api/src/call.ts",
    find: "  chain: Schema.Array(FrameSchema),",
    replace: "  chain: Schema.UndefinedOr(Schema.Array(FrameSchema)),",
    catcher: { test: actionCall, title: "rejects a decision that neither continues nor blocks" },
  },
];
