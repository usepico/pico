const accepted = "packages/kernel-api/test/types/accepted.type-test.ts";
const handlers = "packages/kernel-api/test/types/handlers.type-test.ts";
const requires = "packages/kernel-api/test/types/requires.type-test.ts";
const specs = "packages/kernel-api/test/types/specs.type-test.ts";

export default [
  {
    id: "kernel-api: (a) missing handler [handlers become optional]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K], Granted<Allowed>>;',
    replace:
      '  readonly [K in keyof Api["actions"]]?: Handler<Api["actions"][K], Granted<Allowed>>;',
    catcher: { typecheck: handlers, line: "// @ts-expect-error handlers: one missing" },
  },
  {
    id: "kernel-api: (b) handler key [handlers become optional and extra keys pass]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K], Granted<Allowed>>;',
    replace:
      '  readonly [K in keyof Api["actions"]]?: Handler<Api["actions"][K], Granted<Allowed>>;',
    also: [
      {
        find: "      Result & ExtraCheck<Api, Result> & HandlerCheck<Api, Result>",
        replace: "      Result & HandlerCheck<Api, Result>",
      },
    ],
    catcher: { typecheck: handlers, line: "// @ts-expect-error handlers: keyed by name" },
  },
  {
    id: "kernel-api: (extra) handler for an undeclared action [extra keys pass]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "      Result & ExtraCheck<Api, Result> & HandlerCheck<Api, Result>",
    replace: "      Result & HandlerCheck<Api, Result>",
    catcher: {
      typecheck: handlers,
      line: [
        "// @ts-expect-error handlers: an extra key",
        "// @ts-expect-error handlers: in one member of a union, an extra key",
        "// @ts-expect-error handlers: on one return path, an extra key",
      ],
    },
  },
  {
    id: "kernel-api: (extra, union) a handler only one member of the result carries [extra keys read from keyof Result]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '        K in Exclude<MemberKeys<Result>, keyof Api["actions"]>',
    replace: '        K in Exclude<keyof Result, keyof Api["actions"]>',
    catcher: {
      typecheck: handlers,
      line: "// @ts-expect-error handlers: in one member of a union, an extra key",
    },
  },
  {
    id: "kernel-api: (names) an action is named <name>_<key> [the type keeps the old form]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "    ? ActionDef<`${Name}/${K}`, Name, Kind, S>",
    replace:
      "    ? ActionDef<`${Name extends `${string}/${infer Short}` ? Short : never}_${K}`, Name, Kind, S>",
    catcher: { typecheck: specs, line: "// @ts-expect-error action name: not <name>_<key>" },
  },
  {
    id: "kernel-api: (names) an action is named <plugin name>_<key> [the type names it with an underscore]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "    ? ActionDef<`${Name}/${K}`, Name, Kind, S>",
    replace: "    ? ActionDef<`${Name}_${K}`, Name, Kind, S>",
    catcher: { typecheck: accepted, line: "export const actionAndHookNames: Types.Equals<" },
  },
  {
    id: "kernel-api: (names) a hook is named <name>.<key> [the type keeps the old form]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "      ? HookDef<V, `${Name}/${K}`>",
    replace:
      "      ? HookDef<V, `${Name extends `${string}/${infer Short}` ? Short : never}.${K}`>",
    catcher: { typecheck: specs, line: "// @ts-expect-error hook name: not <name>.<key>" },
  },
  {
    id: "kernel-api: (names) a hook is named <plugin name>_<key> [the type names it with an underscore]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "      ? HookDef<V, `${Name}/${K}`>",
    replace: "      ? HookDef<V, `${Name}_${K}`>",
    catcher: { typecheck: accepted, line: "export const actionAndHookNames: Types.Equals<" },
  },
  {
    id: "kernel-api: (F3) wrong input to a found action [the found function takes any action's input]",
    file: "packages/kernel-api/src/actions.ts",
    find: "  ) => Effect.Effect<Option.Option<CallAction<D>>>;",
    replace: "  ) => Effect.Effect<Option.Option<CallAction<CallableAction>>>;",
    catcher: { typecheck: handlers, line: "// @ts-expect-error found action: wrong input" },
  },
  {
    id: "kernel-api: (e) timeout as a number [timeout also takes a number]",
    file: "packages/kernel-api/src/action.ts",
    find: "  readonly timeout?: Duration.Duration;",
    replace: "  readonly timeout?: Duration.Duration | number;",
    catcher: { typecheck: specs, line: "// @ts-expect-error spec timeout: a number" },
  },
  {
    id: "kernel-api: (e) CallOptions.timeout as a number [timeout also takes a number]",
    file: "packages/kernel-api/src/call.ts",
    find: "  readonly timeout?: Duration.Duration;",
    replace: "  readonly timeout?: Duration.Duration | number;",
    catcher: { typecheck: handlers, line: "// @ts-expect-error call options timeout: a number" },
  },
  {
    id: "kernel-api: (e) HandlerOptions.timeout as a number [timeout also takes a number]",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  readonly timeout?: Duration.Duration;",
    replace: "  readonly timeout?: Duration.Duration | number;",
    catcher: { typecheck: handlers, line: "// @ts-expect-error handler options timeout: a number" },
  },
  {
    id: "kernel-api: (run) Hooks.run takes options",
    file: "packages/kernel-api/src/hooks.ts",
    find: "  static readonly run = <A>(hook: HookDef<A>, value: A) =>",
    replace:
      "  static readonly run = <A>(hook: HookDef<A>, value: A, _options?: HandlerOptions) =>",
    catcher: { typecheck: handlers, line: "// @ts-expect-error Hooks.run: options" },
  },
  {
    id: "kernel-api: (h) run result off the output schema [run may succeed with anything]",
    file: "packages/kernel-api/src/action.ts",
    find: "  ) => Effect.Effect<OutputOf<D>, ActionFailed, HandlerServices | R>;",
    replace: "  ) => Effect.Effect<unknown, ActionFailed, HandlerServices | R>;",
    catcher: {
      typecheck: handlers,
      line: "// @ts-expect-error handler output: a number for a string",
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
      typecheck: handlers,
      line: [
        "// @ts-expect-error hook handler: another type",
        "// @ts-expect-error action-call handler: an outcome",
      ],
    },
  },
  {
    id: "kernel-api: (plugin name) invalid plugin name [no name check]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '    name: Name &\n      Checked<Name, IsPluginName<Name>, "a plugin name, <scope>/<name> in lowercase kebab">,',
    replace: "    name: Name,",
    catcher: { typecheck: specs, line: "// @ts-expect-error plugin name: capitals" },
  },
  {
    id: "kernel-api: (plugin name, union) a union with an invalid member [validity checked per member]",
    file: "packages/kernel-api/src/names.ts",
    find: "> = string extends S ? unknown : [Ok] extends [true] ? unknown : Invalid<Expected>;",
    replace: "> = string extends S ? unknown : Ok extends true ? unknown : Invalid<Expected>;",
    catcher: {
      typecheck: specs,
      line: "// @ts-expect-error plugin name: one bad member of a union",
    },
  },
  {
    id: "kernel-api: (key) invalid action key [no key check on actions]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "      readonly actions?: A & KeyCheck<A>;",
    replace: "      readonly actions?: A;",
    catcher: {
      typecheck: specs,
      line: [
        "// @ts-expect-error action key: underscore",
        "// @ts-expect-error action key: capitals",
        "// @ts-expect-error action key: dot",
        "// @ts-expect-error action key: slash",
        "// @ts-expect-error action key: empty",
        "// @ts-expect-error action map: a union",
      ],
    },
  },
  {
    id: "kernel-api: (hook-key) invalid hook key [no key check on hooks]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "      readonly hooks?: H & KeyCheck<H> & SharedKeyCheck<NoInfer<A>, NoInfer<H>>;",
    replace: "      readonly hooks?: H & SharedKeyCheck<NoInfer<A>, NoInfer<H>>;",
    catcher: {
      typecheck: specs,
      line: [
        "// @ts-expect-error hook key: capitals",
        "// @ts-expect-error hook key: slash",
        "// @ts-expect-error hook map: a union",
      ],
    },
  },
  {
    id: "kernel-api: (key, union) a choice between maps counts as one map [actions and hooks a member lacks vanish]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "type KeyCheck<R> = [IsUnion<R>] extends [true]",
    replace: "type KeyCheck<R> = [false] extends [true]",
    catcher: {
      typecheck: specs,
      line: [
        "// @ts-expect-error action map: a union",
        "// @ts-expect-error hook map: a union",
        "// @ts-expect-error action map: an overlapping union",
      ],
    },
  },
  {
    id: "kernel-api: (key, overlapping union) a union whose members share keys counts as one map [IsUnion answers boolean]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "type IsUnion<T, U = T> = true extends (T extends unknown ? ([U] extends [T] ? false : true) : never)\n  ? true\n  : false;",
    replace:
      "type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never;",
    catcher: { typecheck: specs, line: "// @ts-expect-error action map: an overlapping union" },
  },
  {
    id: "kernel-api: (key, index) a map with a string index passes [Handlers asks for no handler]",
    file: "packages/kernel-api/src/plugin.ts",
    find: '      ? Invalid<"a map whose keys are known at compile time">',
    replace: "      ? unknown",
    catcher: { typecheck: specs, line: "// @ts-expect-error action map: any string key" },
  },
  {
    id: "kernel-api: (name) a spec takes a name [SpecFields keeps name]",
    file: "packages/kernel-api/src/action.ts",
    find: "interface SpecFields {\n  readonly description: string;",
    replace: "interface SpecFields {\n  readonly description: string;\n  readonly name?: string;",
    catcher: { typecheck: specs, line: "// @ts-expect-error spec field: name" },
  },
  {
    id: "kernel-api: (key, slash) a key may hold a slash [IsKebab takes /]",
    file: "packages/kernel-api/src/names.ts",
    find: '  ? C extends Alnum\n    ? KebabRest<Rest>\n    : C extends "-"',
    replace: '  ? C extends Alnum | "/"\n    ? KebabRest<Rest>\n    : C extends "-"',
    catcher: {
      typecheck: specs,
      line: ["// @ts-expect-error action key: slash", "// @ts-expect-error hook key: slash"],
    },
  },
  {
    id: "kernel-api: (key, empty) an empty key passes [IsKebab takes the empty string]",
    file: "packages/kernel-api/src/names.ts",
    find: "  : false;\n\nexport type IsPluginName",
    replace: "  : true;\n\nexport type IsPluginName",
    catcher: { typecheck: specs, line: "// @ts-expect-error action key: empty" },
  },
  {
    id: "kernel-api: (S7, union) a field only one union member declares [Field reads the union's common keys]",
    file: "packages/kernel-api/src/action.ts",
    find: "type Field<S, K extends PropertyKey, Default> = S extends unknown",
    replace: "type Field<S, K extends PropertyKey, Default> = [S] extends [unknown]",
    catcher: {
      typecheck: handlers,
      line: "// @ts-expect-error handler timeout: next to a union's fixed one",
    },
  },
  {
    id: "kernel-api: (S7) handler timeout next to a fixed one [handler timeout always allowed]",
    file: "packages/kernel-api/src/action.ts",
    find: "    ? (input: InputOf<D>) => Duration.Duration\n    : never;",
    replace:
      "    ? (input: InputOf<D>) => Duration.Duration\n    : (input: InputOf<D>) => Duration.Duration;",
    catcher: {
      typecheck: handlers,
      line: [
        "// @ts-expect-error handler timeout: next to a maybe fixed one",
        "// @ts-expect-error handler timeout: next to a fixed one",
      ],
    },
  },
  {
    id: "kernel-api: (S7, widened) handler timeout next to an optional fixed one [allowed when the fixed one may be absent]",
    file: "packages/kernel-api/src/action.ts",
    find: '  readonly timeout?: [D["timeout"]] extends [undefined]',
    replace: '  readonly timeout?: undefined extends D["timeout"]',
    catcher: {
      typecheck: handlers,
      line: "// @ts-expect-error handler timeout: next to a maybe fixed one",
    },
  },
  {
    id: "kernel-api: (input) an empty Struct input [the check lets it through]",
    file: "packages/kernel-api/src/action.ts",
    find: '    ? { readonly input: Invalid<"an empty Struct accepts any value; leave input out"> }',
    replace: "    ? unknown",
    catcher: {
      typecheck: specs,
      line: [
        "// @ts-expect-error input: an empty Struct",
        "// @ts-expect-error input: a named empty Struct",
      ],
    },
  },
  {
    id: "kernel-api: (agent field) a spec takes any field [no field check]",
    file: "packages/kernel-api/src/action.ts",
    find: '  readonly [K in Exclude<MemberKeys<S>, SpecKey>]?: Invalid<"not a field of an action spec">;',
    replace: "  readonly [K in Exclude<MemberKeys<S>, SpecKey>]?: unknown;",
    catcher: {
      typecheck: specs,
      line: [
        "// @ts-expect-error spec field: expose",
        "// @ts-expect-error spec field: session",
        "// @ts-expect-error spec field: replaySafe",
        "// @ts-expect-error spec field: delegates",
        "// @ts-expect-error spec field: in one member of a union, expose",
        "// @ts-expect-error spec field: name",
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
      typecheck: specs,
      line: "// @ts-expect-error spec field: in one member of a union, expose",
    },
  },
  {
    id: "kernel-api: (reason) interruption is a reason of ActionFailed [an Interrupted reason]",
    file: "packages/kernel-api/src/call.ts",
    find: "  reason: Schema.Union([Failed, Invalid, Denied, Timeout]),",
    replace:
      '  reason: Schema.Union([Failed, Invalid, Denied, Timeout, Schema.TaggedStruct("Interrupted", { message: Schema.String })]),',
    catcher: { typecheck: handlers, line: "// @ts-expect-error ActionFailed reason: Interrupted" },
  },
  {
    id: "kernel-api: (setup) a setup reaches every handler service [SetupServices widens to HandlerServices]",
    file: "packages/kernel-api/src/setup-services.ts",
    find: "export type SetupServices = PluginData | Hooks;",
    replace: 'export type SetupServices = import("./handler-services.ts").HandlerServices;',
    catcher: {
      typecheck: requires,
      line: [
        "// @ts-expect-error setup: a call to a declared plugin",
        "// @ts-expect-error setup: a call in forked work",
        "// @ts-expect-error setup: a call in a finalizer",
      ],
    },
  },
  {
    id: "kernel-api: (setup) setup's services are the handler services [define ignores SetupServices]",
    file: "packages/kernel-api/src/plugin.ts",
    find: "  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope | Uses<Allowed>>;",
    replace:
      '  ) => Effect.Effect<Result, unknown, import("./handler-services.ts").HandlerServices | Scope.Scope | Uses<Allowed>>;',
    catcher: {
      typecheck: requires,
      line: "// @ts-expect-error setup: a call to a declared plugin",
    },
  },
  {
    id: "kernel-api: (services) handlers reach the setup's Scope [HandlerServices widens]",
    file: "packages/kernel-api/src/handler-services.ts",
    find: "export type HandlerServices = PluginData | Hooks | Actions;",
    replace:
      'export type HandlerServices = PluginData | Hooks | Actions | import("effect/Scope").Scope;',
    catcher: { typecheck: handlers, line: "// @ts-expect-error hook handler: the setup's Scope" },
  },
  {
    id: "kernel-api: (services) handlers lose Actions [HandlerServices narrows]",
    file: "packages/kernel-api/src/handler-services.ts",
    find: "export type HandlerServices = PluginData | Hooks | Actions;",
    replace: "export type HandlerServices = PluginData | Hooks;",
    catcher: { typecheck: accepted, line: "export const handlerServices: Types.Equals<" },
  },
  {
    id: "kernel-api: (Kernel.call) a call by name answers with its output [Outcome becomes Json]",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  ) => Effect.Effect<Outcome, E, Uses<typeof kernelName & PluginName>>;",
    replace: "  ) => Effect.Effect<Schema.Json, E, Uses<typeof kernelName & PluginName>>;",
    catcher: { typecheck: accepted, line: "export const byNameAnswersOutcome: Types.Equals<" },
  },
  {
    id: "kernel-api: (Kernel.call) a settled failure is dropped [the call never fails]",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  ) => Effect.Effect<Outcome, E, Uses<typeof kernelName & PluginName>>;",
    replace: "  ) => Effect.Effect<Outcome, never, Uses<typeof kernelName & PluginName>>;",
    catcher: {
      typecheck: accepted,
      line: "export const settledFailureIsTheCallsFailure: Types.Equals<",
    },
  },
  {
    id: "kernel-api: (Kernel.catalog) the catalog lists names only",
    file: "packages/kernel-api/src/kernel.ts",
    find: "    ReadonlyArray<CatalogEntry>,\n    never,",
    replace: "    ReadonlyArray<ActionName>,\n    never,",
    catcher: { typecheck: accepted, line: "export const catalogListsEntries: Types.Equals<" },
  },
  {
    id: "kernel-api: (Kernel.call) a call by name with no settled may fail with anything",
    file: "packages/kernel-api/src/kernel.ts",
    find: "  static override readonly call = <E = never>(",
    replace: "  static override readonly call = <E = unknown>(",
    catcher: { typecheck: accepted, line: "export const byNameFailsOnlyInSettled: Types.Equals<" },
  },
];
