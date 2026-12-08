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
  actionsInstance:
    "// @ts-expect-error (requires, Actions instance) `send` calls pico/job through the Actions service",
  actionsInstanceSubscribe:
    "// @ts-expect-error (requires, Actions instance subscribe) `feed` follows pico/job through the Actions service",
  hooksInstance:
    "// @ts-expect-error (requires, Hooks instance) a hook handler registered through the Hooks service calls pico/job",
  actionCallInstance:
    "// @ts-expect-error (requires, Hooks instance actionCall) an action.call handler registered through the Hooks service calls pico/job",
  lifecycleInstance:
    "// @ts-expect-error (requires, Lifecycle instance) work registered through the Lifecycle service calls pico/job",
};

export default [
  {
    id: "kernel-api: (requires) Actions.call puts no Uses in R [a call to any plugin compiles]",
    file: "packages/kernel-api/src/actions.ts",
    find: '  ) => Effect.Effect<OutputOf<D>, ActionFailed, Uses<D["plugin"]>>;',
    replace: "  ) => Effect.Effect<OutputOf<D>, ActionFailed>;",
    catcher: {
      typecheck: misuses,
      line: [
        undeclared.handler,
        undeclared.hook,
        undeclared.actionCall,
        undeclared.afterStartup,
        undeclared.widened,
        undeclared.actionsInstance,
        undeclared.hooksInstance,
        undeclared.actionCallInstance,
        undeclared.lifecycleInstance,
      ],
    },
  },
  {
    id: "kernel-api: (requires, subscribe) Actions.subscribe puts no Uses in R [a subscription to any plugin compiles]",
    file: "packages/kernel-api/src/actions.ts",
    find: '  ) => Stream.Stream<OutputOf<D>, ActionFailed, Uses<D["plugin"]>>;',
    replace: "  ) => Stream.Stream<OutputOf<D>, ActionFailed>;",
    catcher: {
      typecheck: misuses,
      line: [undeclared.subscribe, undeclared.actionsInstanceSubscribe],
    },
  },
  {
    id: "kernel-api: (requires, Actions instance) only the static Actions.call puts Uses in R",
    file: "packages/kernel-api/src/actions.ts",
    find: '  ) => Effect.Effect<OutputOf<D>, ActionFailed, Uses<D["plugin"]>>;',
    replace: "  ) => Effect.Effect<OutputOf<D>, ActionFailed>;",
    also: [
      {
        find: "  ) => Actions.use((actions) => actions.call(action, input, options));",
        replace:
          '  ): Effect.Effect<OutputOf<D>, ActionFailed, Actions | Uses<D["plugin"]>> =>\n    Actions.use((actions) => actions.call(action, input, options));',
      },
    ],
    catcher: { typecheck: misuses, line: undeclared.actionsInstance },
  },
  {
    id: "kernel-api: (requires, Actions instance subscribe) only the static Actions.subscribe puts Uses in R",
    file: "packages/kernel-api/src/actions.ts",
    find: '  ) => Stream.Stream<OutputOf<D>, ActionFailed, Uses<D["plugin"]>>;',
    replace: "  ) => Stream.Stream<OutputOf<D>, ActionFailed>;",
    also: [
      {
        find: "  static readonly subscribe = <D extends StreamAction>(action: D, input: InputOf<D>) =>",
        replace:
          '  static readonly subscribe = <D extends StreamAction>(action: D, input: InputOf<D>): Stream.Stream<OutputOf<D>, ActionFailed, Actions | Uses<D["plugin"]>> =>',
      },
    ],
    catcher: { typecheck: misuses, line: undeclared.actionsInstanceSubscribe },
  },
  {
    id: "kernel-api: (requires, Hooks instance) only the static Hooks.on passes a handler's Uses to setup",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  ) => Effect.Effect<void, never, Exclude<R, HandlerServices>>;",
    replace: "  ) => Effect.Effect<void>;",
    also: [
      {
        find: "  ) => Hooks.use((hooks) => hooks.on(hook, handler, options));",
        replace:
          "  ): Effect.Effect<void, never, Hooks | Exclude<R, HandlerServices>> =>\n    Hooks.use((hooks) => hooks.on(hook, handler, options));",
      },
    ],
    catcher: { typecheck: misuses, line: undeclared.hooksInstance },
  },
  {
    id: "kernel-api: (requires, Hooks instance actionCall) only the static Hooks.actionCall.on passes a handler's Uses to setup",
    file: "packages/kernel-api/src/hooks.ts",
    find: "    ) => Effect.Effect<void, never, Exclude<ServicesOf<H>, HandlerServices>>;",
    replace: "    ) => Effect.Effect<void>;",
    also: [
      {
        find: "    on: <H extends AnyActionCallHandler>(handler: H, options?: HandlerOptions) =>",
        replace:
          "    on: <H extends AnyActionCallHandler>(handler: H, options?: HandlerOptions): Effect.Effect<void, never, Hooks | Exclude<ServicesOf<H>, HandlerServices>> =>",
      },
    ],
    catcher: { typecheck: misuses, line: undeclared.actionCallInstance },
  },
  {
    id: "kernel-api: (requires, Lifecycle instance) only the static Lifecycle.afterStartup passes work's Uses to setup",
    file: "packages/kernel-api/src/lifecycle.ts",
    find: "  ) => Effect.Effect<void, never, Exclude<R, HandlerServices>>;",
    replace: "  ) => Effect.Effect<void>;",
    also: [
      {
        find: "  static readonly afterStartup = <R extends WorkNeeds>(work: Effect.Effect<void, unknown, R>) =>",
        replace:
          "  static readonly afterStartup = <R extends WorkNeeds>(work: Effect.Effect<void, unknown, R>): Effect.Effect<void, never, Lifecycle | Exclude<R, HandlerServices>> =>",
      },
    ],
    catcher: { typecheck: misuses, line: undeclared.lifecycleInstance },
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
    find: "  ) => Effect.Effect<void, never, Exclude<R, HandlerServices>>;",
    replace: "  ) => Effect.Effect<void>;",
    catcher: {
      typecheck: misuses,
      line: [undeclared.hook, undeclared.hooksInstance],
    },
  },
  {
    id: "kernel-api: (requires, actionCall.on) an action.call handler's Uses stay out of setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "    ) => Effect.Effect<void, never, Exclude<ServicesOf<H>, HandlerServices>>;",
    replace: "    ) => Effect.Effect<void>;",
    catcher: {
      typecheck: misuses,
      line: [undeclared.actionCall, undeclared.actionCallInstance],
    },
  },
  {
    id: "kernel-api: (requires, afterStartup) work's Uses stay out of setup's R",
    file: "packages/kernel-api/src/lifecycle.ts",
    find: "  ) => Effect.Effect<void, never, Exclude<R, HandlerServices>>;",
    replace: "  ) => Effect.Effect<void>;",
    catcher: {
      typecheck: misuses,
      line: [undeclared.afterStartup, undeclared.lifecycleInstance],
    },
  },
  {
    id: "kernel-api: (leak, Hooks.on) a hook handler's handler services reach setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  ) => Effect.Effect<void, never, Exclude<R, HandlerServices>>;",
    replace: "  ) => Effect.Effect<void, never, R>;",
    catcher: { typecheck: examples, line: "export const callingListenerNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (leak, actionCall.on) an action.call handler's handler services reach setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "    ) => Effect.Effect<void, never, Exclude<ServicesOf<H>, HandlerServices>>;",
    replace: "    ) => Effect.Effect<void, never, ServicesOf<H>>;",
    catcher: { typecheck: examples, line: "export const callingDeciderNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (leak, afterStartup) work's handler services reach setup's R",
    file: "packages/kernel-api/src/lifecycle.ts",
    find: "  ) => Effect.Effect<void, never, Exclude<R, HandlerServices>>;",
    replace: "  ) => Effect.Effect<void, never, R>;",
    catcher: { typecheck: examples, line: "export const warmCacheNeeds: Types.Equals<" },
  },
  {
    id: "kernel-api: (afterStartup services) work after startup may need any service [no constraint on R]",
    file: "packages/kernel-api/src/lifecycle.ts",
    find: "type WorkNeeds = HandlerServices | Uses<string>;",
    replace: "type WorkNeeds = unknown;",
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (afterStartup services) work after startup gets the handler services, not Lifecycle",
    },
  },
  {
    id: "kernel-api: (actionCall services) an action.call handler may need any service [no constraint on R]",
    file: "packages/kernel-api/src/hooks.ts",
    find: "type AnyActionCallHandler = ActionCallHandler<Uses<string>>;",
    replace:
      "type AnyActionCallHandler = (call: Call, input: Schema.Json) => Effect.Effect<Decision, unknown, unknown>;",
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (actionCall services) an action.call handler gets the handler services, not Lifecycle",
    },
  },
  {
    id: "kernel-api: (hook services) a hook handler may need any service [no constraint on R]",
    file: "packages/kernel-api/src/hooks.ts",
    find: "type HandlerNeeds = HandlerServices | Uses<string>;",
    replace: "type HandlerNeeds = unknown;",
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
    find: "  readonly optional?: never;",
    replace: "  readonly optional?: Requires;",
    catcher: {
      typecheck: misuses,
      line: [
        "  // @ts-expect-error (optional) `optional` is gone; Actions.find needs no declaration",
        "// @ts-expect-error (optional, variable) options held in a variable cannot carry `optional` either",
      ],
    },
  },
  {
    id: "kernel-api: (requires, own) a plugin may not call its own actions",
    file: "packages/kernel-api/src/plugin.ts",
    find: 'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Api["id"] | Req[number]["id"];',
    replace: 'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Req[number]["id"];',
    catcher: { typecheck: examples, line: "    Effect.gen(function* setupTodo() {" },
  },
  {
    id: "kernel-api: (requires, wide) a requires typed as an array passes",
    file: "packages/kernel-api/src/plugin.ts",
    find: '  ? Invalid<"a tuple of plugin APIs, such as [TodoApi]">',
    replace: "  ? unknown",
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (requires, wide) an array type cannot say which plugins it holds",
    },
  },
  {
    id: "kernel-api: (requires, union) a union of plugin ids counts as known",
    file: "packages/kernel-api/src/plugin.ts",
    find: "type IsKnownId<Id> = PluginId extends Id ? false : [IsUnion<Id>] extends [false] ? true : false;",
    replace: "type IsKnownId<Id> = PluginId extends Id ? false : true;",
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (requires, union) an element that may be either plugin proves neither",
    },
  },
  {
    id: "kernel-api: (requires, dynamic id) a plugin id typed as string counts as known",
    file: "packages/kernel-api/src/plugin.ts",
    find: "type IsKnownId<Id> = PluginId extends Id ? false : [IsUnion<Id>] extends [false] ? true : false;",
    replace: "type IsKnownId<Id> = [IsUnion<Id>] extends [false] ? true : false;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (requires, dynamic id) a plugin whose id is any string could be any plugin",
    },
  },
  {
    id: "kernel-api: (requires, dynamic id) Plugin.define skips the check on its own id",
    file: "packages/kernel-api/src/plugin.ts",
    find: "    api: Api & ApiCheck<Api>,",
    replace: "    api: Api,",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (requires, dynamic id) a plugin whose id is any string could be any plugin",
    },
  },
  {
    id: "kernel-api: (requires, union) Plugin.define skips the check on requires",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  readonly requires?: Req & RequiresCheck<Req>;",
    replace: "  readonly requires?: Req;",
    catcher: {
      typecheck: misuses,
      line: [
        "  // @ts-expect-error (requires, wide) an array type cannot say which plugins it holds",
        "  // @ts-expect-error (requires, union) an element that may be either plugin proves neither",
        "  // @ts-expect-error (requires, tuple union) a requires that may or may not hold a plugin proves nothing",
      ],
    },
  },
  {
    id: "kernel-api: (requires, tuple union) a choice between tuples counts as one tuple",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  : [IsUnion<Req>] extends [true]",
    replace: "  : [false] extends [true]",
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (requires, tuple union) a requires that may or may not hold a plugin proves nothing",
    },
  },
  {
    id: "kernel-api: (extra, no actions) a plugin with no actions may return any handler",
    file: "packages/kernel-api/src/plugin.ts",
    find: "] extends [never]\n  ? unknown\n  : {",
    replace:
      '] extends [never]\n  ? unknown\n  : keyof Api["actions"] extends never\n  ? unknown\n  : {',
    catcher: {
      typecheck: misuses,
      line: "    // @ts-expect-error (extra, no actions) a plugin with no actions returns no handler",
    },
  },
  {
    id: "kernel-api: (requires, id pattern) a plugin id typed as a pattern counts as known",
    file: "packages/kernel-api/src/plugin.ts",
    find: "type KnownId<Id extends string> = {} extends Record<Id, 1> ? string : Id;",
    replace: "type KnownId<Id extends string> = Id;",
    catcher: {
      typecheck: misuses,
      line: [
        "// @ts-expect-error (requires, id pattern) a plugin whose id is a pattern could be pico/job",
        "  // @ts-expect-error (requires, id pattern) a required plugin whose id is a pattern proves no plugin",
      ],
    },
  },
];
