export default [
  {
    id: "(a) missing handler [handlers become optional]",
    file: "packages/plugin-api/src/plugin.ts",
    find: '  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K]>;',
    replace: '  readonly [K in keyof Api["actions"]]?: Handler<Api["actions"][K]>;',
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (a) setup returns no handler for `add`",
    },
  },
  {
    id: "(b) handler key [handlers become optional and extra keys pass]",
    file: "packages/plugin-api/src/plugin.ts",
    find: '  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K]>;',
    replace: '  readonly [K in keyof Api["actions"]]?: Handler<Api["actions"][K]>;',
    also: [
      {
        find: "    options: DefineOptions<Settings, Result & ExtraCheck<Api, Result>>,",
        replace: "    options: DefineOptions<Settings, Result>,",
      },
    ],
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (b) handlers are keyed by `add`, not by the action name `notes_add`",
    },
  },
  {
    id: "(extra) handler for an undeclared action [extra keys pass]",
    file: "packages/plugin-api/src/plugin.ts",
    find: "    options: DefineOptions<Settings, Result & ExtraCheck<Api, Result>>,",
    replace: "    options: DefineOptions<Settings, Result>,",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: [
        "// @ts-expect-error (extra) a handler for an undeclared action never runs",
        "// @ts-expect-error (extra, union) one member of the result has a handler for an undeclared action",
        "// @ts-expect-error (extra, gen) one return has a handler for an undeclared action",
      ],
    },
  },
  {
    id: "(b) action name [derive <name>-<key>]",
    file: "packages/plugin-api/src/plugin.ts",
    find: '    ? ActionDef<Field<S, "name", `${Prefix}_${K}`>, Kind, S>',
    replace: '    ? ActionDef<Field<S, "name", `${Prefix}-${K}`>, Kind, S>',
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (b) the derived name is `notes_add`",
    },
  },
  {
    id: "(b, widened) optional name override [the type assumes it is absent]",
    file: "packages/plugin-api/src/plugin.ts",
    find: '    ? ActionDef<Field<S, "name", `${Prefix}_${K}`>, Kind, S>',
    replace:
      "    ? ActionDef<S extends { readonly name: infer N extends string } ? N : `${Prefix}_${K}`, Kind, S>",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (b, widened) `find` may carry its own name",
    },
  },
  {
    id: "(c) call.session [always a SessionId]",
    file: "packages/plugin-api/src/call.ts",
    find: "  readonly session: HasSession extends true ? SessionId : SessionId | undefined;",
    replace: "  readonly session: SessionId;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (c) `add` lacks `session: true`, so `call.session` may be undefined",
    },
  },
  {
    id: "(d) Actions.call without session [options always optional]",
    file: "packages/plugin-api/src/actions.ts",
    find: "  ? [options: CallOptions & { readonly session: SessionId }]",
    replace: "  ? [options?: CallOptions & { readonly session?: SessionId }]",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: [
        "// @ts-expect-error (d) `job_list` has `session: true`",
        "// @ts-expect-error (d) `job_wait` has `session: true`, also when found through Actions.find",
      ],
    },
  },
  {
    id: "(d, widened) Actions.call on a boolean session [only a literal true needs a session]",
    file: "packages/plugin-api/src/actions.ts",
    find: 'type CallArgs<D extends AnyAction> = true extends D["session"]',
    replace: 'type CallArgs<D extends AnyAction> = D["session"] extends true',
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (d, widened) `look` may need a session",
    },
  },
  {
    id: "(F3) wrong input to a found action [the found function takes any action's input]",
    file: "packages/plugin-api/src/actions.ts",
    find: "  ) => Effect.Effect<Option.Option<CallAction<D>>>;",
    replace: "  ) => Effect.Effect<Option.Option<CallAction<AnyAction>>>;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (F3) `job_wait` takes `seconds`, also when found through Actions.find",
    },
  },
  {
    id: "(e) timeout as a number [timeout also takes a number]",
    file: "packages/plugin-api/src/action.ts",
    find: "  readonly timeout?: Duration.Duration;",
    replace: "  readonly timeout?: Duration.Duration | number;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (e) a fixed timeout is a Duration",
    },
  },
  {
    id: "(e) CallOptions.timeout as a number [timeout also takes a number]",
    file: "packages/plugin-api/src/call.ts",
    find: "  readonly timeout?: Duration.Duration;",
    replace: "  readonly timeout?: Duration.Duration | number;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (e) CallOptions.timeout is a Duration",
    },
  },
  {
    id: "(e) HandlerOptions.timeout as a number [timeout also takes a number]",
    file: "packages/plugin-api/src/hooks.ts",
    find: "  readonly timeout?: Duration.Duration;",
    replace: "  readonly timeout?: Duration.Duration | number;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (e) HandlerOptions.timeout is a Duration",
    },
  },
  {
    id: "(f) query declares replaySafe [queries accept replaySafe]",
    file: "packages/plugin-api/src/action.ts",
    find: "  readonly replaySafe?: never;",
    replace: "  readonly replaySafe?: boolean;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (f) only a command declares replaySafe",
    },
  },
  {
    id: "(g) replaySafe with delegates: true [no ReplayCheck]",
    file: "packages/plugin-api/src/action.ts",
    find: "    spec: S & NameCheck<S> & ReplayCheck<S> & InputCheck<S>,",
    replace: "    spec: S & NameCheck<S> & InputCheck<S>,",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (g) a delegating command must not rerun after a crash",
    },
  },
  {
    id: "(g, widened) replaySafe with a boolean delegates [only a literal true counts]",
    file: "packages/plugin-api/src/action.ts",
    find: '    ? true extends Field<S, "delegates", false>',
    replace: '    ? Field<S, "delegates", false> extends true',
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (g, widened) a command that may delegate must not rerun after a crash",
    },
  },
  {
    id: "(h) run result off the output schema [run may succeed with anything]",
    file: "packages/plugin-api/src/action.ts",
    find: "    OutputOf<D>,",
    replace: "    unknown,",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (h) `add` outputs `count` as a number",
    },
  },
  {
    id: "(i) action.call handler returns an outcome [handler may succeed with anything]",
    file: "packages/plugin-api/src/hooks.ts",
    find: ") => Effect.Effect<Decision, unknown, HandlerServices>;",
    replace: ") => Effect.Effect<unknown, unknown, HandlerServices>;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (i) a handler decides; the core makes the outcome",
    },
  },
  {
    id: "(id) invalid plugin id [no id check]",
    file: "packages/plugin-api/src/plugin.ts",
    find: '    id: Id & Checked<Id, IsPluginId<Id>, "a plugin id, <scope>/<name> in lowercase kebab">,',
    replace: "    id: Id,",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (id) a plugin id is <scope>/<name> in lowercase kebab",
    },
  },
  {
    id: "(id, union) and (name, union) a union with an invalid member [validity checked per member]",
    file: "packages/plugin-api/src/names.ts",
    find: "> = string extends S ? unknown : [Ok] extends [true] ? unknown : Invalid<Expected>;",
    replace: "> = string extends S ? unknown : Ok extends true ? unknown : Invalid<Expected>;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: [
        "// @ts-expect-error (id, union) every member of the union must be a plugin id",
        "// @ts-expect-error (name, union) every member of the union must be an action name",
      ],
    },
  },
  {
    id: "(key) invalid action key [no key check on actions]",
    file: "packages/plugin-api/src/plugin.ts",
    find: "    parts: { readonly actions?: A & KeyCheck<A>; readonly hooks?: H & KeyCheck<H> },",
    replace: "    parts: { readonly actions?: A; readonly hooks?: H & KeyCheck<H> },",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (key) an action key is lowercase kebab",
    },
  },
  {
    id: "(hook-key) invalid hook key [no key check on hooks]",
    file: "packages/plugin-api/src/plugin.ts",
    find: "    parts: { readonly actions?: A & KeyCheck<A>; readonly hooks?: H & KeyCheck<H> },",
    replace: "    parts: { readonly actions?: A & KeyCheck<A>; readonly hooks?: H },",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (hook-key) a hook key is lowercase kebab",
    },
  },
  {
    id: "(name) invalid action name [no name check]",
    file: "packages/plugin-api/src/action.ts",
    find: "    spec: S & NameCheck<S> & InputCheck<S>,",
    replace: "    spec: S & InputCheck<S>,",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (name) an action name has no dot",
    },
  },
  {
    id: "(S7) handler timeout next to a fixed one [handler timeout always allowed]",
    file: "packages/plugin-api/src/action.ts",
    find: "    : never;",
    replace: "    : (input: InputOf<D>) => Duration.Duration;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: [
        "// @ts-expect-error (S7, widened) `crawl` may declare a fixed timeout in api.ts",
        "// @ts-expect-error (S7) `report` declares a fixed timeout in api.ts",
      ],
    },
  },
  {
    id: "(S7, widened) handler timeout next to an optional fixed one [allowed when the fixed one may be absent]",
    file: "packages/plugin-api/src/action.ts",
    find: '  readonly timeout?: [D["timeout"]] extends [undefined]',
    replace: '  readonly timeout?: undefined extends D["timeout"]',
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (S7, widened) `crawl` may declare a fixed timeout in api.ts",
    },
  },
  {
    id: "(S11) Delegate without delegates: true [every run gets Delegate]",
    file: "packages/plugin-api/src/action.ts",
    find: '    HandlerServices | (D["delegates"] extends true ? Delegate : never)',
    replace: "    HandlerServices | Delegate",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (S11) `add` does not declare `delegates: true`",
    },
  },
  {
    id: "(S3) Hooks.on listener returns another type [listener may succeed with anything]",
    file: "packages/plugin-api/src/hooks.ts",
    find: `  readonly on: <A>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<A, unknown, HandlerServices>,`,
    replace: `  readonly on: <A>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<unknown, unknown, HandlerServices>,`,
    also: [
      {
        find: `  static readonly on = <A>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<A, unknown, HandlerServices>,`,
        replace: `  static readonly on = <A>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<unknown, unknown, HandlerServices>,`,
      },
    ],
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (S3) a listener returns the hook's value type",
    },
  },
  {
    id: "(F1) a tail requires Delegate [tail consumers need Delegate]",
    file: "packages/plugin-api/src/transcript.ts",
    find: "=> Stream.Stream<Entry>;",
    replace: '=> Stream.Stream<Entry, never, import("./delegate.ts").Delegate>;',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const sessionTail: Stream.Stream<Entry, never, Transcript> = Transcript.tail(",
    },
  },
  {
    id: "(F1) a tail can fail [tail consumers handle store errors]",
    file: "packages/plugin-api/src/transcript.ts",
    find: "=> Stream.Stream<Entry>;",
    replace: "=> Stream.Stream<Entry, unknown>;",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const sessionTail: Stream.Stream<Entry, never, Transcript> = Transcript.tail(",
    },
  },
  {
    id: "(F1) afterStartup work gets Delegate [a tail consumer reaches Delegate]",
    file: "packages/plugin-api/src/lifecycle.ts",
    find: "    work: Effect.Effect<void, unknown, HandlerServices>,\n",
    replace:
      '    work: Effect.Effect<void, unknown, HandlerServices | import("./delegate.ts").Delegate>,\n',
    also: [
      {
        find: "(work: Effect.Effect<void, unknown, HandlerServices>) =>",
        replace:
          '(work: Effect.Effect<void, unknown, HandlerServices | import("./delegate.ts").Delegate>) =>',
      },
    ],
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (F1) a tail consumer gets no Delegate",
    },
  },
  {
    id: "(d, b, S7, name: union) a field only one union member declares [Field reads the union's common keys]",
    file: "packages/plugin-api/src/action.ts",
    find: "export type Field<S, K extends PropertyKey, Default> = S extends unknown",
    replace: "export type Field<S, K extends PropertyKey, Default> = [S] extends [unknown]",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: [
        "// @ts-expect-error (d, union) one member of `look`'s spec has `session: true`",
        "// @ts-expect-error (b, union) one member of `named`'s spec carries its own name",
        "// @ts-expect-error (S7, union) one member of `crawl`'s spec declares a fixed timeout",
        "// @ts-expect-error (name, union spec) one member of the spec carries an invalid name",
      ],
    },
  },
  {
    id: "(g, union) replaySafe and delegates in one union member [the replay check reads the union's common keys]",
    file: "packages/plugin-api/src/action.ts",
    find: "type ReplayUnsafe<S> = S extends unknown",
    replace: "type ReplayUnsafe<S> = [S] extends [unknown]",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (g, union) one member of the spec delegates and declares replaySafe",
    },
  },
  {
    id: "(name, optional) an optional literal name [only a required name is checked]",
    file: "packages/plugin-api/src/action.ts",
    find: 'type NameCheck<S, N extends string = Extract<Field<S, "name", never>, string>> =',
    replace:
      "type NameCheck<S, N extends string = S extends { readonly name: infer M extends string } ? M : never> =",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (name, optional) a name the spec may carry is still an action name",
    },
  },
  {
    id: "(extra, union) a handler only one member of the result carries [extra keys read from keyof Result]",
    file: "packages/plugin-api/src/plugin.ts",
    find: '        K in Exclude<MemberKeys<Result>, keyof Api["actions"]>',
    replace: '        K in Exclude<keyof Result, keyof Api["actions"]>',
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (extra, union) one member of the result has a handler for an undeclared action",
    },
  },
  {
    id: "(reason) interruption is a reason of ActionFailed [an Interrupted reason]",
    file: "packages/plugin-api/src/call.ts",
    find: "  reason: Schema.Union([Failed, Invalid, Denied, Timeout]),",
    replace:
      '  reason: Schema.Union([Failed, Invalid, Denied, Timeout, Schema.TaggedStruct("Interrupted", { message: Schema.String })]),',
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (reason) interruption is not a reason of ActionFailed",
    },
  },
  {
    id: "ActionFailed.failed gives the Invalid reason",
    file: "packages/plugin-api/src/call.ts",
    find: "    return new ActionFailed({ reason: new Failed({ message }) });",
    replace: "    return new ActionFailed({ reason: new Invalid({ message }) });",
    catcher: {
      test: "packages/core/src/outcomes.test.ts",
      title: "reaches a typed caller as an ActionFailed whose reason",
    },
  },
  {
    id: "ActionFailed's message is not its reason's",
    file: "packages/plugin-api/src/call.ts",
    find: "    return this.reason.message;",
    replace: '    return "";',
    catcher: {
      test: "packages/core/src/outcomes.test.ts",
      title: "reaches a typed caller as an ActionFailed whose reason",
    },
  },
  {
    id: "(setup) a setup reaches every handler service [SetupServices widens to HandlerServices]",
    file: "packages/plugin-api/src/setup-services.ts",
    find: "export type SetupServices = PluginData | Hooks | Providers | Transcript | Lifecycle;",
    replace:
      'export type SetupServices = import("./handler-services.ts").HandlerServices | Lifecycle;',
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: [
        "// @ts-expect-error (setup) a setup cannot call an action",
        "// @ts-expect-error (setup, forked) work a setup forks cannot call an action either",
        "// @ts-expect-error (setup, sessions) a setup cannot reach sessions",
        "// @ts-expect-error (setup, finalizer) a setup's finalizer cannot call an action",
      ],
    },
  },
  {
    id: "(lifecycle) afterStartup work gets only setup services [no actions after startup]",
    file: "packages/plugin-api/src/lifecycle.ts",
    find: "    work: Effect.Effect<void, unknown, HandlerServices>,\n",
    replace:
      '    work: Effect.Effect<void, unknown, import("./setup-services.ts").SetupServices>,\n',
    also: [
      {
        find: "(work: Effect.Effect<void, unknown, HandlerServices>) =>",
        replace:
          '(work: Effect.Effect<void, unknown, import("./setup-services.ts").SetupServices>) =>',
      },
    ],
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "  setup: () => Lifecycle.afterStartup(Effect.forever(addMilk)),",
    },
  },
  {
    id: "(lifecycle) afterStartup work cannot fail [error never]",
    file: "packages/plugin-api/src/lifecycle.ts",
    find: "    work: Effect.Effect<void, unknown, HandlerServices>,\n",
    replace: "    work: Effect.Effect<void, never, HandlerServices>,\n",
    also: [
      {
        find: "(work: Effect.Effect<void, unknown, HandlerServices>) =>",
        replace: "(work: Effect.Effect<void, never, HandlerServices>) =>",
      },
    ],
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "  setup: () => Lifecycle.afterStartup(Effect.forever(addMilk)),",
    },
  },
  {
    id: "(setup) setup's services are the handler services [define ignores SetupServices]",
    file: "packages/plugin-api/src/plugin.ts",
    find: "  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope>;",
    replace:
      '  ) => Effect.Effect<Result, unknown, import("./handler-services.ts").HandlerServices | import("./lifecycle.ts").Lifecycle | Scope.Scope>;',
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: [
        "// @ts-expect-error (setup) a setup cannot call an action",
        "// @ts-expect-error (setup, forked) work a setup forks cannot call an action either",
        "// @ts-expect-error (setup, sessions) a setup cannot reach sessions",
        "// @ts-expect-error (setup, finalizer) a setup's finalizer cannot call an action",
      ],
    },
  },
  {
    id: "(input) an empty Struct input [the check lets it through]",
    file: "packages/plugin-api/src/action.ts",
    find: '    ? { readonly input: Invalid<"an empty Struct accepts any value; leave input out"> }',
    replace: "    ? unknown",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: [
        "// @ts-expect-error (input) an empty Struct accepts any value; leave input out",
        "// @ts-expect-error (input, alias) an empty Struct behind a name accepts any value as well",
      ],
    },
  },
  {
    id: "(stream, command) a command streams [CommandSpec takes stream]",
    file: "packages/plugin-api/src/action.ts",
    find: "  readonly stream?: never;",
    replace: "  readonly stream?: boolean;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (stream, command) only a query streams",
    },
  },
  {
    id: "(stream, timeout) a stream query declares a fixed timeout [StreamSpec takes timeout]",
    file: "packages/plugin-api/src/action.ts",
    find: "  readonly expose?: never;\n  readonly timeout?: never;",
    replace: "  readonly expose?: never;\n  readonly timeout?: Duration.Duration;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (stream, timeout) a stream query has no timeout",
    },
  },
  {
    id: "(stream, expose) a stream query declares expose [StreamSpec takes expose]",
    file: "packages/plugin-api/src/action.ts",
    find: "  readonly expose?: never;",
    replace: "  readonly expose?: Expose;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (stream, expose) a stream query is never offered to the model",
    },
  },
  {
    id: "(stream, render) a stream query handler renders [StreamHandler takes render]",
    file: "packages/plugin-api/src/action.ts",
    find: "  readonly render?: never;",
    replace: "  readonly render?: (output: OutputOf<D>) => string;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (stream, render) a stream query has no render",
    },
  },
  {
    id: "(stream, handler timeout) a stream query handler computes a timeout [StreamHandler takes timeout]",
    file: "packages/plugin-api/src/action.ts",
    find: "  readonly render?: never;\n  readonly timeout?: never;",
    replace:
      "  readonly render?: never;\n  readonly timeout?: (input: InputOf<D>) => Duration.Duration;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (stream, handler timeout) a stream query has no timeout",
    },
  },
  {
    id: "(stream, Effect) a stream query handler returns an Effect [every handler is a CallHandler]",
    file: "packages/plugin-api/src/action.ts",
    find: "  ? StreamHandler<D>\n",
    replace: "  ? CallHandler<D>\n",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (stream, Effect) a stream query's handler returns a Stream",
    },
  },
  {
    id: "(query, Stream) a query handler returns a Stream [Handler ignores stream]",
    file: "packages/plugin-api/src/action.ts",
    find: '= D["stream"] extends true',
    replace: "= true extends true",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (query, Stream) a query's handler returns an Effect",
    },
  },
  {
    id: "(stream, Actions.call) a plugin calls a stream query [call takes any action]",
    file: "packages/plugin-api/src/actions.ts",
    find: "  readonly call: <D extends CallableAction>(",
    replace: "  readonly call: <D extends AnyAction>(",
    also: [
      {
        find: "  static override readonly call = <D extends CallableAction>(",
        replace: "  static override readonly call = <D extends AnyAction>(",
      },
    ],
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (stream, Actions.call) a plugin cannot call a stream query",
    },
  },
  {
    id: "(stream, Actions.find) a plugin finds a stream query [find takes any action]",
    file: "packages/plugin-api/src/actions.ts",
    find: "  readonly find: <D extends CallableAction>(",
    replace: "  readonly find: <D extends AnyAction>(",
    also: [
      {
        find: "  static readonly find = <D extends CallableAction>(action: D) =>",
        replace: "  static readonly find = <D extends AnyAction>(action: D) =>",
      },
    ],
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (stream, Actions.find) a plugin cannot find a stream query to call",
    },
  },
  {
    id: "(stream) a stream query's ActionDef says it does not stream [stream defaults to false]",
    file: "packages/plugin-api/src/action.ts",
    find: '  readonly stream: Field<S, "stream", false>;',
    replace: "  readonly stream: false;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (stream, Effect) a stream query's handler returns a Stream",
    },
  },
];
