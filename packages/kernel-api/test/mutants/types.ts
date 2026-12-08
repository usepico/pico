const misuses = "packages/kernel-api/test/misuses.ts";
const examples = "packages/kernel-api/test/examples.ts";

export default [
  {
    id: "kernel-api: (a) missing handler [handlers become optional]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K], Uses<Allowed>>;',
    replace: '  readonly [K in keyof Api["actions"]]?: Handler<Api["actions"][K], Uses<Allowed>>;',
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (a) setup returns no handler for `add`",
    },
  },
  {
    id: "kernel-api: (b) handler key [handlers become optional and extra keys pass]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K], Uses<Allowed>>;',
    replace: '  readonly [K in keyof Api["actions"]]?: Handler<Api["actions"][K], Uses<Allowed>>;',
    also: [
      {
        find: "Result & ExtraCheck<Api, Result>>,",
        replace: "Result>,",
      },
    ],
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (b) handlers are keyed by `add`, not by the action name `notes_add`",
    },
  },
  {
    id: "kernel-api: (extra) handler for an undeclared action [extra keys pass]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "Result & ExtraCheck<Api, Result>>,",
    replace: "Result>,",
    catcher: {
      typecheck: misuses,
      line: [
        "// @ts-expect-error (extra) a handler for an undeclared action never runs",
        "// @ts-expect-error (extra, union) one member of the result has a handler for an undeclared action",
        "// @ts-expect-error (extra, gen) one return has a handler for an undeclared action",
      ],
    },
  },
  {
    id: "kernel-api: (extra, union) a handler only one member of the result carries [extra keys read from keyof Result]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '        K in Exclude<MemberKeys<Result>, keyof Api["actions"]>',
    replace: '        K in Exclude<keyof Result, keyof Api["actions"]>',
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (extra, union) one member of the result has a handler for an undeclared action",
    },
  },
  {
    id: "kernel-api: (b) action name [derive <name>-<key>]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '    ? ActionDef<Field<S, "name", `${NameOf<Id>}_${K}`>, Id, Kind, S>',
    replace: '    ? ActionDef<Field<S, "name", `${NameOf<Id>}-${K}`>, Id, Kind, S>',
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (b) the derived name is `notes_add`",
    },
  },
  {
    id: "kernel-api: (b, widened) optional name override [the type assumes it is absent]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '    ? ActionDef<Field<S, "name", `${NameOf<Id>}_${K}`>, Id, Kind, S>',
    replace:
      "    ? ActionDef<S extends { readonly name: infer N extends string } ? N : `${NameOf<Id>}_${K}`, Id, Kind, S>",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (b, widened) `find` may carry its own name",
    },
  },
  {
    id: "kernel-api: (names) a hook is named <name>_<key> [the type names it with an underscore]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "      ? HookDef<V, `${NameOf<Id>}.${K}`>",
    replace: "      ? HookDef<V, `${NameOf<Id>}_${K}`>",
    catcher: { typecheck: examples, line: "export const todoNames: Types.Equals<" },
  },
  {
    id: "kernel-api: (F3) wrong input to a found action [the found function takes any action's input]",
    file: "packages/kernel-api/src/actions.ts",
    find: "  ) => Effect.Effect<Option.Option<CallAction<D>>>;",
    replace: "  ) => Effect.Effect<Option.Option<CallAction<CallableAction>>>;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (F3) `job_wait` takes `seconds`, also when found through Actions.find",
    },
  },
  {
    id: "kernel-api: (e) timeout as a number [timeout also takes a number]",
    file: "packages/kernel-api/src/action.ts",
    find: "  readonly timeout?: Duration.Duration;",
    replace: "  readonly timeout?: Duration.Duration | number;",
    catcher: { typecheck: misuses, line: "// @ts-expect-error (e) a fixed timeout is a Duration" },
  },
  {
    id: "kernel-api: (e) CallOptions.timeout as a number [timeout also takes a number]",
    file: "packages/kernel-api/src/call.ts",
    find: "  readonly timeout?: Duration.Duration;",
    replace: "  readonly timeout?: Duration.Duration | number;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (e) CallOptions.timeout is a Duration",
    },
  },
  {
    id: "kernel-api: (e) HandlerOptions.timeout as a number [timeout also takes a number]",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  readonly timeout?: Duration.Duration;",
    replace: "  readonly timeout?: Duration.Duration | number;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (e) HandlerOptions.timeout is a Duration",
    },
  },
  {
    id: "kernel-api: (run) Hooks.run takes options",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  static readonly run = <A>(hook: HookDef<A>, value: A) =>",
    replace:
      "  static readonly run = <A>(hook: HookDef<A>, value: A, _options?: HandlerOptions) =>",
    catcher: { typecheck: misuses, line: "// @ts-expect-error (run) Hooks.run takes no options" },
  },
  {
    id: "kernel-api: (h) run result off the output schema [run may succeed with anything]",
    file: "packages/kernel-api/src/action.ts",
    find: "  ) => Effect.Effect<OutputOf<D>, ActionFailed, HandlerServices | R>;",
    replace: "  ) => Effect.Effect<unknown, ActionFailed, HandlerServices | R>;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (h) `add` outputs `count` as a number",
    },
  },
  {
    id: "kernel-api: (i) action.call handler returns an outcome [handler may succeed with anything]",
    file: "packages/kernel-api/src/hooks.ts",
    find: "type AnyActionCallHandler = ActionCallHandler<Uses<string>>;",
    replace:
      "type AnyActionCallHandler = (call: Call, input: Schema.Json) => Effect.Effect<unknown, unknown, HandlerServices | Uses<string>>;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (i) a handler decides; the kernel makes the outcome",
    },
  },
  {
    id: "kernel-api: (S3) Hooks.on listener returns another type [listener may succeed with anything]",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  readonly on: <A, R extends HandlerNeeds>(\n    hook: HookDef<A>,\n    handler: (value: A) => Effect.Effect<A, unknown, R>,",
    replace:
      "  readonly on: <A, R extends HandlerNeeds>(\n    hook: HookDef<A>,\n    handler: (value: A) => Effect.Effect<unknown, unknown, R>,",
    also: [
      {
        find: "  static readonly on = <A, R extends HandlerNeeds>(\n    hook: HookDef<A>,\n    handler: (value: A) => Effect.Effect<A, unknown, R>,",
        replace:
          "  static readonly on = <A, R extends HandlerNeeds>(\n    hook: HookDef<A>,\n    handler: (value: A) => Effect.Effect<unknown, unknown, R>,",
      },
    ],
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (S3) a listener returns the hook's value type",
    },
  },
  {
    id: "kernel-api: (id) invalid plugin id [no id check]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '    id: Id & Checked<Id, IsPluginId<Id>, "a plugin id, <scope>/<name> in lowercase kebab">,',
    replace: "    id: Id,",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (id) a plugin id is <scope>/<name> in lowercase kebab",
    },
  },
  {
    id: "kernel-api: (id, union) and (name, union) a union with an invalid member [validity checked per member]",
    file: "packages/kernel-api/src/names.ts",
    find: "> = string extends S ? unknown : [Ok] extends [true] ? unknown : Invalid<Expected>;",
    replace: "> = string extends S ? unknown : Ok extends true ? unknown : Invalid<Expected>;",
    catcher: {
      typecheck: misuses,
      line: [
        "// @ts-expect-error (id, union) every member of the union must be a plugin id",
        "// @ts-expect-error (name, union) every member of the union must be an action name",
      ],
    },
  },
  {
    id: "kernel-api: (key) invalid action key [no key check on actions]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "    parts: { readonly actions?: A & KeyCheck<A>; readonly hooks?: H & KeyCheck<H> },",
    replace: "    parts: { readonly actions?: A; readonly hooks?: H & KeyCheck<H> },",
    catcher: {
      typecheck: misuses,
      line: [
        "// @ts-expect-error (key) an action key is lowercase kebab",
        "  // @ts-expect-error (key, union) an action map that may hold either action binds neither",
      ],
    },
  },
  {
    id: "kernel-api: (hook-key) invalid hook key [no key check on hooks]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "    parts: { readonly actions?: A & KeyCheck<A>; readonly hooks?: H & KeyCheck<H> },",
    replace: "    parts: { readonly actions?: A & KeyCheck<A>; readonly hooks?: H },",
    catcher: {
      typecheck: misuses,
      line: [
        "// @ts-expect-error (hook-key) a hook key is lowercase kebab",
        "  // @ts-expect-error (hook-key, union) a hook map that may hold either hook binds neither",
      ],
    },
  },
  {
    id: "kernel-api: (key, union) a choice between maps counts as one map [actions and hooks a member lacks vanish]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "type KeyCheck<R> = [IsUnion<R>] extends [true]",
    replace: "type KeyCheck<R> = [false] extends [true]",
    catcher: {
      typecheck: misuses,
      line: [
        "  // @ts-expect-error (key, union) an action map that may hold either action binds neither",
        "  // @ts-expect-error (hook-key, union) a hook map that may hold either hook binds neither",
        "  // @ts-expect-error (key, overlapping union) a map that may or may not hold `wait` binds only `send`",
      ],
    },
  },
  {
    id: "kernel-api: (key, overlapping union) a union whose members share keys counts as one map [IsUnion answers boolean]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "type IsUnion<T, U = T> = true extends (T extends unknown ? ([U] extends [T] ? false : true) : never)\n  ? true\n  : false;",
    replace:
      "type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never;",
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (key, overlapping union) a map that may or may not hold `wait` binds only `send`",
    },
  },
  {
    id: "kernel-api: (key, index) a map with a string index passes [Handlers asks for no handler]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '      ? Invalid<"a map whose keys are known at compile time">',
    replace: "      ? unknown",
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (key, index) a map with any string key names no action to handle",
    },
  },
  {
    id: "kernel-api: (name) invalid action name [no name check]",
    file: "packages/kernel-api/src/action.ts",
    find: "    ? { readonly name: Invalid<Expected> }",
    replace: "    ? unknown",
    catcher: { typecheck: misuses, line: "// @ts-expect-error (name) an action name has no dot" },
  },
  {
    id: "kernel-api: (name, optional) an optional literal name [only a required name is checked]",
    file: "packages/kernel-api/src/action.ts",
    find: 'type NameCheck<S, N extends string = Extract<Field<S, "name", never>, string>> =',
    replace:
      "type NameCheck<S, N extends string = S extends { readonly name: infer M extends string } ? M : never> =",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (name, optional) a name the spec may carry is still an action name",
    },
  },
  {
    id: "kernel-api: (b, S7, name: union) a field only one union member declares [Field reads the union's common keys]",
    file: "packages/kernel-api/src/action.ts",
    find: "export type Field<S, K extends PropertyKey, Default> = S extends unknown",
    replace: "export type Field<S, K extends PropertyKey, Default> = [S] extends [unknown]",
    catcher: {
      typecheck: misuses,
      line: [
        "// @ts-expect-error (b, union) one member of `named`'s spec carries its own name",
        "// @ts-expect-error (S7, union) one member of `crawl`'s spec declares a fixed timeout",
        "// @ts-expect-error (name, union spec) one member of the spec carries an invalid name",
      ],
    },
  },
  {
    id: "kernel-api: (S7) handler timeout next to a fixed one [handler timeout always allowed]",
    file: "packages/kernel-api/src/action.ts",
    find: "    ? (input: InputOf<D>) => Duration.Duration\n    : never;",
    replace:
      "    ? (input: InputOf<D>) => Duration.Duration\n    : (input: InputOf<D>) => Duration.Duration;",
    catcher: {
      typecheck: misuses,
      line: [
        "// @ts-expect-error (S7, widened) `crawl` may declare a fixed timeout in api.ts",
        "// @ts-expect-error (S7) `write` declares a fixed timeout in api.ts",
      ],
    },
  },
  {
    id: "kernel-api: (S7, widened) handler timeout next to an optional fixed one [allowed when the fixed one may be absent]",
    file: "packages/kernel-api/src/action.ts",
    find: '  readonly timeout?: [D["timeout"]] extends [undefined]',
    replace: '  readonly timeout?: undefined extends D["timeout"]',
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (S7, widened) `crawl` may declare a fixed timeout in api.ts",
    },
  },
  {
    id: "kernel-api: (input) an empty Struct input [the check lets it through]",
    file: "packages/kernel-api/src/action.ts",
    find: '    ? { readonly input: Invalid<"an empty Struct accepts any value; leave input out"> }',
    replace: "    ? unknown",
    catcher: {
      typecheck: misuses,
      line: [
        "// @ts-expect-error (input) an empty Struct accepts any value; leave input out",
        "// @ts-expect-error (input, alias) an empty Struct behind a name accepts any value as well",
      ],
    },
  },
  {
    id: "kernel-api: (agent field) a spec takes any field [no field check]",
    file: "packages/kernel-api/src/action.ts",
    find: '  readonly [K in Exclude<MemberKeys<S>, SpecKey>]?: Invalid<"not a field of an action spec">;',
    replace: "  readonly [K in Exclude<MemberKeys<S>, SpecKey>]?: unknown;",
    catcher: {
      typecheck: misuses,
      line: [
        "// @ts-expect-error (agent field) the loop, not the spec, decides what the model sees",
        "// @ts-expect-error (agent field) a spec has no session",
        "// @ts-expect-error (agent field) recovery reruns queries and never commands",
        "// @ts-expect-error (agent field) any handler may nest calls with `under`",
        "// @ts-expect-error (agent field, union) one member of the spec carries an agent field",
      ],
    },
  },
  {
    id: "kernel-api: (agent field, union) a field only one member of the spec carries [fields read from keyof S]",
    file: "packages/kernel-api/src/action.ts",
    find: '  readonly [K in Exclude<MemberKeys<S>, SpecKey>]?: Invalid<"not a field of an action spec">;',
    replace:
      '  readonly [K in Exclude<keyof S, SpecKey>]?: Invalid<"not a field of an action spec">;',
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (agent field, union) one member of the spec carries an agent field",
    },
  },
  {
    id: "kernel-api: (reason) interruption is a reason of ActionFailed [an Interrupted reason]",
    file: "packages/kernel-api/src/call.ts",
    find: "  reason: Schema.Union([Failed, Invalid, Denied, Timeout]),",
    replace:
      '  reason: Schema.Union([Failed, Invalid, Denied, Timeout, Schema.TaggedStruct("Interrupted", { message: Schema.String })]),',
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (reason) interruption is not a reason of ActionFailed",
    },
  },
  {
    id: "kernel-api: (setup) a setup reaches every handler service [SetupServices widens to HandlerServices]",
    file: "packages/kernel-api/src/setup-services.ts",
    find: "export type SetupServices = PluginData | Hooks | Lifecycle;",
    replace:
      'export type SetupServices = import("./handler-services.ts").HandlerServices | Lifecycle;',
    catcher: {
      typecheck: misuses,
      line: [
        "// @ts-expect-error (setup) a setup cannot call an action, even of a plugin it requires",
        "// @ts-expect-error (setup, forked) work a setup forks cannot call an action either",
        "// @ts-expect-error (setup, finalizer) a setup's finalizer cannot call an action",
        "// @ts-expect-error (setup, Kernel) a setup cannot call an action by name",
      ],
    },
  },
  {
    id: "kernel-api: (setup) setup's services are the handler services [define ignores SetupServices]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope | Uses<Allowed>>;",
    replace:
      '  ) => Effect.Effect<Result, unknown, import("./handler-services.ts").HandlerServices | import("./lifecycle.ts").Lifecycle | Scope.Scope | Uses<Allowed>>;',
    catcher: {
      typecheck: misuses,
      line: [
        "// @ts-expect-error (setup) a setup cannot call an action, even of a plugin it requires",
        "// @ts-expect-error (setup, Kernel) a setup cannot call an action by name",
      ],
    },
  },
  {
    id: "kernel-api: (services) handlers reach Lifecycle [HandlerServices widens]",
    file: "packages/kernel-api/src/handler-services.ts",
    find: "export type HandlerServices = PluginData | Hooks | Actions | Kernel;",
    replace:
      'export type HandlerServices = PluginData | Hooks | Actions | Kernel | import("./lifecycle.ts").Lifecycle;',
    catcher: {
      typecheck: misuses,
      line: "  // @ts-expect-error (hook services) a hook handler gets the handler services, not Lifecycle",
    },
  },
  {
    id: "kernel-api: (services) handlers lose Kernel [HandlerServices narrows]",
    file: "packages/kernel-api/src/handler-services.ts",
    find: "export type HandlerServices = PluginData | Hooks | Actions | Kernel;",
    replace: "export type HandlerServices = PluginData | Hooks | Actions;",
    catcher: { typecheck: examples, line: "export const handlerServices: Types.Equals<" },
  },
  {
    id: "kernel-api: (lifecycle) afterStartup work cannot fail [error never]",
    file: "packages/kernel-api/src/lifecycle.ts",
    find: "    work: Effect.Effect<void, unknown, R>,\n  ) => Effect.Effect<void, never,",
    replace: "    work: Effect.Effect<void, never, R>,\n  ) => Effect.Effect<void, never,",
    also: [
      {
        find: "<R extends WorkNeeds>(work: Effect.Effect<void, unknown, R>) =>",
        replace: "<R extends WorkNeeds>(work: Effect.Effect<void, never, R>) =>",
      },
    ],
    catcher: {
      typecheck: misuses,
      line: "  setup: () => Lifecycle.afterStartup(Effect.forever(addMilk)),",
    },
  },
  {
    id: "kernel-api: (Kernel.call) a call by name answers with its output [Outcome becomes Json]",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  ) => Effect.Effect<Outcome, E>;",
    replace: "  ) => Effect.Effect<Schema.Json, E>;",
    catcher: { typecheck: examples, line: "export const byNameOutcome: Types.Equals<" },
  },
  {
    id: "kernel-api: (Kernel.call) a settled failure is dropped [the call never fails]",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  ) => Effect.Effect<Outcome, E>;",
    replace: "  ) => Effect.Effect<Outcome>;",
    catcher: { typecheck: examples, line: "export const settledError: Types.Equals<" },
  },
  {
    id: "kernel-api: (Kernel.catalog) the catalog lists names only",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  readonly catalog: Effect.Effect<ReadonlyArray<CatalogEntry>>;",
    replace: "  readonly catalog: Effect.Effect<ReadonlyArray<ActionName>>;",
    catcher: { typecheck: examples, line: "export const catalogEntries: Types.Equals<" },
  },
  {
    id: "kernel-api: (Kernel.call) a call by name with no settled may fail with anything",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  static override readonly call = <E = never>(",
    replace: "  static override readonly call = <E = unknown>(",
    catcher: { typecheck: examples, line: "export const byNameFailsOnlyInSettled: Types.Equals<" },
  },
];
