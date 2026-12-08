const misuses = "packages/kernel-api/test/misuses.ts";
const examples = "packages/kernel-api/test/examples.ts";

const undeclared = {
  handler:
    "// @ts-expect-error (requires, handler) `send` calls pico/job, which is not in requires",
  hook: "// @ts-expect-error (requires, Hooks.on) a hook handler calls pico/job, which is not in requires",
  actionCall:
    "// @ts-expect-error (requires, actionCall.on) an action.call handler calls pico/job, which is not in requires",
  afterStartup:
    "// @ts-expect-error (requires, afterStartup) work after startup calls pico/job, which is not in requires",
  subscribe:
    "// @ts-expect-error (requires, subscribe) `feed` follows pico/job's lines, and pico/job is not in requires",
  widened:
    "// @ts-expect-error (requires, widened) an action whose plugin id is any PluginId is in no requires",
};

export default [
  {
    id: "kernel-api: (requires) Actions.call puts no Uses in R [a call to any plugin compiles]",
    file: "packages/kernel-api/src/actions.ts",
    find: '  ): Effect.Effect<OutputOf<D>, ActionFailed, Actions | Uses<D["plugin"]>> =>',
    replace: "  ): Effect.Effect<OutputOf<D>, ActionFailed, Actions> =>",
    catcher: {
      typecheck: misuses,
      line: [
        undeclared.handler,
        undeclared.hook,
        undeclared.actionCall,
        undeclared.afterStartup,
        undeclared.widened,
      ],
    },
  },
  {
    id: "kernel-api: (requires, subscribe) Actions.subscribe puts no Uses in R [a subscription to any plugin compiles]",
    file: "packages/kernel-api/src/actions.ts",
    find: '  ): Stream.Stream<OutputOf<D>, ActionFailed, Actions | Uses<D["plugin"]>> =>',
    replace: "  ): Stream.Stream<OutputOf<D>, ActionFailed, Actions> =>",
    catcher: { typecheck: misuses, line: undeclared.subscribe },
  },
  {
    id: "kernel-api: (requires, find) Actions.find puts Uses in R [find needs requires]",
    file: "packages/kernel-api/src/actions.ts",
    find: "  static readonly find = <D extends CallableAction>(action: D) =>\n    Actions.use((actions) => actions.find(action));",
    replace:
      '  static readonly find = <D extends CallableAction>(action: D): Effect.Effect<Option.Option<CallAction<D>>, never, Actions | Uses<D["plugin"]>> =>\n    Actions.use((actions) => actions.find(action));',
    catcher: {
      typecheck: examples,
      line: "export const findUsesNothing: Types.Equals<",
    },
  },
  {
    id: "kernel-api: (requires, Hooks.on) a hook handler's Uses stay out of setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  ): Effect.Effect<void, never, Hooks | Exclude<R, HandlerServices>> =>\n    Hooks.use((hooks) => hooks.on(hook, handler, options));",
    replace:
      "  ): Effect.Effect<void, never, Hooks> =>\n    Hooks.use((hooks) => hooks.on(hook, handler, options));",
    catcher: {
      typecheck: misuses,
      line: undeclared.hook,
    },
  },
  {
    id: "kernel-api: (requires, actionCall.on) an action.call handler's Uses stay out of setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "    ): Effect.Effect<void, never, Hooks | Exclude<R, HandlerServices>> =>\n      Hooks.use((hooks) => hooks.actionCall.on(handler, options)),",
    replace:
      "    ): Effect.Effect<void, never, Hooks> =>\n      Hooks.use((hooks) => hooks.actionCall.on(handler, options)),",
    catcher: { typecheck: misuses, line: undeclared.actionCall },
  },
  {
    id: "kernel-api: (requires, afterStartup) work's Uses stay out of setup's R",
    file: "packages/kernel-api/src/lifecycle.ts",
    find: "  ): Effect.Effect<void, never, Lifecycle | Exclude<R, HandlerServices>> =>",
    replace: "  ): Effect.Effect<void, never, Lifecycle> =>",
    catcher: { typecheck: misuses, line: undeclared.afterStartup },
  },
  {
    id: "kernel-api: (leak, Hooks.on) a hook handler's handler services reach setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  ): Effect.Effect<void, never, Hooks | Exclude<R, HandlerServices>> =>\n    Hooks.use((hooks) => hooks.on(hook, handler, options));",
    replace:
      "  ): Effect.Effect<void, never, Hooks | R> =>\n    Hooks.use((hooks) => hooks.on(hook, handler, options));",
    catcher: { typecheck: examples, line: "export const callingListenerNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (leak, actionCall.on) an action.call handler's handler services reach setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "    ): Effect.Effect<void, never, Hooks | Exclude<R, HandlerServices>> =>\n      Hooks.use((hooks) => hooks.actionCall.on(handler, options)),",
    replace:
      "    ): Effect.Effect<void, never, Hooks | R> =>\n      Hooks.use((hooks) => hooks.actionCall.on(handler, options)),",
    catcher: { typecheck: examples, line: "export const callingDeciderNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (leak, afterStartup) work's handler services reach setup's R",
    file: "packages/kernel-api/src/lifecycle.ts",
    find: "  ): Effect.Effect<void, never, Lifecycle | Exclude<R, HandlerServices>> =>",
    replace: "  ): Effect.Effect<void, never, Lifecycle | R> =>",
    catcher: { typecheck: examples, line: "export const warmCacheNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (leak, default) a hook handler that needs nothing puts every Uses in setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  static readonly on = <A, R extends HandlerNeeds = never>(",
    replace: "  static readonly on = <A, R extends HandlerNeeds = HandlerNeeds>(",
    catcher: { typecheck: examples, line: "export const listenerNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (leak, default) an action.call handler that needs nothing puts every Uses in setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "    on: <R extends HandlerNeeds = never>(",
    replace: "    on: <R extends HandlerNeeds = HandlerNeeds>(",
    catcher: { typecheck: examples, line: "export const deciderNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (leak, default) work that needs nothing puts every Uses in setup's R",
    file: "packages/kernel-api/src/lifecycle.ts",
    find: "  static readonly afterStartup = <R extends HandlerServices | Uses<string> = never>(",
    replace:
      "  static readonly afterStartup = <R extends HandlerServices | Uses<string> = HandlerServices | Uses<string>>(",
    catcher: { typecheck: examples, line: "export const warmTodosNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (afterStartup services) work after startup may need any service [no constraint on R]",
    file: "packages/kernel-api/src/lifecycle.ts",
    find: "  static readonly afterStartup = <R extends HandlerServices | Uses<string> = never>(",
    replace: "  static readonly afterStartup = <R = never>(",
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (afterStartup services) work after startup gets the handler services, not Lifecycle",
    },
  },
  {
    id: "kernel-api: (actionCall services) an action.call handler may need any service [no constraint on R]",
    file: "packages/kernel-api/src/hooks.ts",
    find: "    on: <R extends HandlerNeeds = never>(",
    replace: "    on: <R = never>(",
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (actionCall services) an action.call handler gets the handler services, not Lifecycle",
    },
  },
  {
    id: "kernel-api: (hook services) a hook handler may need any service [no constraint on R]",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  static readonly on = <A, R extends HandlerNeeds = never>(",
    replace: "  static readonly on = <A, R = never>(",
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (hook services) a hook handler gets the handler services, not Lifecycle",
    },
  },
  {
    id: "kernel-api: (requires, setup) setup may carry Uses of any plugin",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope | Uses<Allowed>>;",
    replace: "  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope | Uses<string>>;",
    catcher: {
      typecheck: misuses,
      line: [undeclared.hook, undeclared.actionCall, undeclared.afterStartup],
    },
  },
  {
    id: "kernel-api: (requires, handlers) a handler may carry Uses of any plugin",
    file: "packages/kernel-api/src/plugin.ts",
    find: '  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K], Uses<Allowed>>;',
    replace: '  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K], Uses<string>>;',
    catcher: {
      typecheck: misuses,
      line: [undeclared.handler, undeclared.subscribe, undeclared.widened],
    },
  },
  {
    id: "kernel-api: (requires, allowed) every plugin id is allowed",
    file: "packages/kernel-api/src/plugin.ts",
    find: 'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Api["id"] | Req[number]["id"];',
    replace:
      'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Api["id"] | PluginId;',
    catcher: {
      typecheck: misuses,
      line: [
        undeclared.handler,
        undeclared.hook,
        undeclared.actionCall,
        undeclared.afterStartup,
        undeclared.subscribe,
        undeclared.widened,
      ],
    },
  },
  {
    id: "kernel-api: (requires, allowed) a plugin may not call its required plugins",
    file: "packages/kernel-api/src/plugin.ts",
    find: 'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Api["id"] | Req[number]["id"];',
    replace: 'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Api["id"];',
    catcher: {
      typecheck: examples,
      line: "  setup: () => Effect.succeed({ count: { run: () => countTodos } }),",
    },
  },
  {
    id: "kernel-api: (requires, plugin id) an action's plugin id is any PluginId",
    file: "packages/kernel-api/src/action.ts",
    find: "  readonly plugin: Plugin & PluginId;",
    replace: "  readonly plugin: PluginId;",
    catcher: {
      typecheck: examples,
      line: "  setup: () => Effect.succeed({ count: { run: () => countTodos } }),",
    },
  },
  {
    id: "kernel-api: (requires, Uses) Uses ignores the plugin id",
    file: "packages/kernel-api/src/uses.ts",
    find: "  readonly [UsesId]: Id;",
    replace: "  readonly [UsesId]: string;",
    catcher: {
      typecheck: misuses,
      line: [undeclared.handler, undeclared.hook, undeclared.widened],
    },
  },
  {
    id: "kernel-api: (optional) Plugin.define takes optional",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  readonly requires?: Req;",
    replace: "  readonly requires?: Req;\n  readonly optional?: Requires;",
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (optional) `optional` is gone; Actions.find needs no declaration",
    },
  },
];
