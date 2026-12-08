const accepted = "packages/kernel-api/test/types/accepted.type-test.ts";
const handlers = "packages/kernel-api/test/types/handlers.type-test.ts";
const requires = "packages/kernel-api/test/types/requires.type-test.ts";

export default [
  {
    id: "kernel-api: (requires) Actions.call puts no Uses in R [a call to any plugin compiles]",
    file: "packages/kernel-api/src/actions.ts",
    find: '  ) => Effect.Effect<OutputOf<D>, ActionFailed, Uses<D["plugin"]>>;',
    replace: "  ) => Effect.Effect<OutputOf<D>, ActionFailed>;",
    catcher: {
      typecheck: requires,
      line: [
        "// @ts-expect-error undeclared call in run",
        "// @ts-expect-error undeclared call in a hook handler",
        "// @ts-expect-error undeclared call in an action-call handler",
        "// @ts-expect-error undeclared call in work a started handler forks",
        "// @ts-expect-error call to an action with a widened plugin id",
        "// @ts-expect-error undeclared call through the Actions service",
        "// @ts-expect-error undeclared call in a handler registered through the Hooks service",
      ],
    },
  },
  {
    id: "kernel-api: (requires, subscribe) Actions.subscribe puts no Uses in R [a subscription to any plugin compiles]",
    file: "packages/kernel-api/src/actions.ts",
    find: '  ) => Stream.Stream<OutputOf<D>, ActionFailed, Uses<D["plugin"]>>;',
    replace: "  ) => Stream.Stream<OutputOf<D>, ActionFailed>;",
    catcher: {
      typecheck: requires,
      line: [
        "// @ts-expect-error undeclared subscribe in run",
        "// @ts-expect-error undeclared subscribe through the Actions service",
      ],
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
    catcher: {
      typecheck: requires,
      line: "// @ts-expect-error undeclared call through the Actions service",
    },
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
    catcher: {
      typecheck: requires,
      line: "// @ts-expect-error undeclared subscribe through the Actions service",
    },
  },
  {
    id: "kernel-api: (requires, Hooks instance) only the static Hooks.on passes a handler's Uses to setup",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  ) => Effect.Effect<void, never, Registered<R>>;",
    replace: "  ) => Effect.Effect<void>;",
    also: [
      {
        find: "  ) => Hooks.use((hooks) => hooks.on(hook, handler, options));",
        replace:
          "  ): Effect.Effect<void, never, Hooks | Registered<R>> =>\n    Hooks.use((hooks) => hooks.on(hook, handler, options));",
      },
    ],
    catcher: {
      typecheck: requires,
      line: "// @ts-expect-error undeclared call in a handler registered through the Hooks service",
    },
  },
  {
    id: "kernel-api: (requires, find) Actions.find puts Uses in R [find needs requires]",
    file: "packages/kernel-api/src/actions.ts",
    find: "  static readonly find = <D extends CallableAction>(action: D) =>\n    Actions.use((actions) => actions.find(action));",
    replace:
      '  static readonly find = <D extends CallableAction>(action: D): Effect.Effect<Option.Option<CallAction<D>>, never, Actions | Uses<D["plugin"]>> =>\n    Actions.use((actions) => actions.find(action));',
    catcher: { typecheck: accepted, line: "export const findNeedsOnlyActions: Types.Equals<" },
  },
  {
    id: "kernel-api: (requires, Hooks.on) a hook handler's Uses stay out of setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  ) => Effect.Effect<void, never, Registered<R>>;",
    replace: "  ) => Effect.Effect<void>;",
    catcher: {
      typecheck: requires,
      line: [
        "// @ts-expect-error undeclared call in a hook handler",
        "// @ts-expect-error undeclared call in an action-call handler",
        "// @ts-expect-error undeclared call in work a started handler forks",
        "// @ts-expect-error undeclared call in a handler registered through the Hooks service",
      ],
    },
  },
  {
    id: "kernel-api: (leak, Hooks.on) a hook handler's handler services reach setup's R",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  ) => Effect.Effect<void, never, Registered<R>>;",
    replace: "  ) => Effect.Effect<void, never, R>;",
    catcher: {
      typecheck: accepted,
      line: [
        "export const hookHandlerPassesUses: Types.Equals<",
        "export const actionCallHandlerPassesUses: Types.Equals<",
        "export const startedHandlerPassesUses: Types.Equals<",
      ],
    },
  },
  {
    id: "kernel-api: (hook services) a hook handler may need any service [no constraint on R]",
    file: "packages/kernel-api/src/hooks.ts",
    find: "type HandlerNeeds = HandlerServices | Kernel | Uses<string>;",
    replace: "type HandlerNeeds = unknown;",
    catcher: { typecheck: handlers, line: "// @ts-expect-error hook handler: the setup's Scope" },
  },
  {
    id: "kernel-api: (requires, setup) setup may carry Uses of any plugin",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope | Uses<Allowed>>;",
    replace: "  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope | Uses<string>>;",
    catcher: {
      typecheck: requires,
      line: [
        "// @ts-expect-error undeclared call in a hook handler",
        "// @ts-expect-error undeclared call in an action-call handler",
        "// @ts-expect-error undeclared call in work a started handler forks",
      ],
    },
  },
  {
    id: "kernel-api: (requires, handlers) a handler may carry Uses of any plugin",
    file: "packages/kernel-api/src/plugin.ts",
    find: '  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K], Granted<Allowed>>;',
    replace: '  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K], Granted<string>>;',
    catcher: {
      typecheck: requires,
      line: [
        "// @ts-expect-error undeclared call in run",
        "// @ts-expect-error undeclared subscribe in run",
        "// @ts-expect-error call to an action with a widened plugin id",
      ],
    },
  },
  {
    id: "kernel-api: (requires, allowed) every plugin id is allowed",
    file: "packages/kernel-api/src/plugin.ts",
    find: 'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Api["id"] | Req[number]["id"];',
    replace:
      'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Api["id"] | PluginId;',
    catcher: {
      typecheck: requires,
      line: [
        "// @ts-expect-error undeclared call in run",
        "// @ts-expect-error undeclared call in a hook handler",
        "// @ts-expect-error undeclared call in an action-call handler",
        "// @ts-expect-error undeclared call in work a started handler forks",
        "// @ts-expect-error undeclared subscribe in run",
        "// @ts-expect-error call to an action with a widened plugin id",
      ],
    },
  },
  {
    id: "kernel-api: (requires, allowed) a plugin may not call its required plugins",
    file: "packages/kernel-api/src/plugin.ts",
    find: 'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Api["id"] | Req[number]["id"];',
    replace: 'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Api["id"];',
    catcher: {
      typecheck: accepted,
      line: "  setup: () => Effect.succeed({ command: { run: () => callDeclared }, stream: streamsText }),",
    },
  },
  {
    id: "kernel-api: (requires, plugin id) an action's plugin id is any PluginId",
    file: "packages/kernel-api/src/action.ts",
    find: "  readonly plugin: Plugin & PluginId;",
    replace: "  readonly plugin: PluginId;",
    catcher: {
      typecheck: accepted,
      line: "  setup: () => Effect.succeed({ command: { run: () => callDeclared }, stream: streamsText }),",
    },
  },
  {
    id: "kernel-api: (requires, Uses) Uses ignores the plugin id",
    file: "packages/kernel-api/src/uses.ts",
    find: "  readonly [UsesId]: Id;",
    replace: "  readonly [UsesId]: string;",
    catcher: {
      typecheck: requires,
      line: [
        "// @ts-expect-error undeclared call in run",
        "// @ts-expect-error undeclared call in a hook handler",
        "// @ts-expect-error call to an action with a widened plugin id",
      ],
    },
  },
  {
    id: "kernel-api: (optional) Plugin.define takes optional",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  readonly optional?: never;",
    replace: "  readonly optional?: Requires;",
    catcher: {
      typecheck: requires,
      line: [
        "// @ts-expect-error optional: on Plugin.define",
        "// @ts-expect-error optional: in an options variable",
      ],
    },
  },
  {
    id: "kernel-api: (requires, own) a plugin may not call its own actions",
    file: "packages/kernel-api/src/plugin.ts",
    find: 'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Api["id"] | Req[number]["id"];',
    replace: 'type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Req[number]["id"];',
    catcher: { typecheck: accepted, line: "    Effect.gen(function* callsOwnActions() {" },
  },
  {
    id: "kernel-api: (requires, wide) a requires typed as an array passes",
    file: "packages/kernel-api/src/plugin.ts",
    find: '  ? Invalid<"a tuple of plugin APIs, such as [TodoApi]">',
    replace: "  ? unknown",
    catcher: { typecheck: requires, line: "// @ts-expect-error requires: an array type" },
  },
  {
    id: "kernel-api: (requires, union) a union of plugin ids counts as known",
    file: "packages/kernel-api/src/plugin.ts",
    find: "type IsKnownId<Id> = PluginId extends Id ? false : [IsUnion<Id>] extends [false] ? true : false;",
    replace: "type IsKnownId<Id> = PluginId extends Id ? false : true;",
    catcher: { typecheck: requires, line: "// @ts-expect-error requires: a union element" },
  },
  {
    id: "kernel-api: (requires, dynamic id) a plugin id typed as string counts as known",
    file: "packages/kernel-api/src/plugin.ts",
    find: "type IsKnownId<Id> = PluginId extends Id ? false : [IsUnion<Id>] extends [false] ? true : false;",
    replace: "type IsKnownId<Id> = [IsUnion<Id>] extends [false] ? true : false;",
    catcher: { typecheck: requires, line: "// @ts-expect-error own id: any string" },
  },
  {
    id: "kernel-api: (requires, dynamic id) Plugin.define skips the check on its own id",
    file: "packages/kernel-api/src/plugin.ts",
    find: "    api: Api & ApiCheck<Api>,",
    replace: "    api: Api,",
    catcher: { typecheck: requires, line: "// @ts-expect-error own id: any string" },
  },
  {
    id: "kernel-api: (requires, union) Plugin.define skips the check on requires",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  readonly requires?: Req & RequiresCheck<Req>;",
    replace: "  readonly requires?: Req;",
    catcher: {
      typecheck: requires,
      line: [
        "// @ts-expect-error requires: an array type",
        "// @ts-expect-error requires: a union element",
        "// @ts-expect-error requires: a union of tuples",
      ],
    },
  },
  {
    id: "kernel-api: (requires, tuple union) a choice between tuples counts as one tuple",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  : [IsUnion<Req>] extends [true]",
    replace: "  : [false] extends [true]",
    catcher: { typecheck: requires, line: "// @ts-expect-error requires: a union of tuples" },
  },
  {
    id: "kernel-api: (extra, no actions) a plugin with no actions may return any handler",
    file: "packages/kernel-api/src/plugin.ts",
    find: 'Exclude<MemberKeys<Result>, keyof Api["actions"]>,\n] extends [never]\n  ? unknown\n  : {',
    replace:
      'Exclude<MemberKeys<Result>, keyof Api["actions"]>,\n] extends [never]\n  ? unknown\n  : keyof Api["actions"] extends never\n  ? unknown\n  : {',
    catcher: {
      typecheck: handlers,
      line: "// @ts-expect-error handlers: any key on a plugin with no actions",
    },
  },
  {
    id: "kernel-api: (requires, id pattern) a plugin id typed as a pattern counts as known",
    file: "packages/kernel-api/src/plugin.ts",
    find: "type KnownId<Id extends string> = {} extends Record<Id, 1> ? string : Id;",
    replace: "type KnownId<Id extends string> = Id;",
    catcher: {
      typecheck: requires,
      line: [
        "// @ts-expect-error own id: a pattern",
        "// @ts-expect-error requires: an id pattern",
      ],
    },
  },
];
