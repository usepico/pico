export default [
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
    id: "(query, Stream) a query handler returns a Stream [a query takes a StreamHandler]",
    file: "packages/plugin-api/src/action.ts",
    find: "  ? CallHandler<D>\n  :",
    replace: "  ? StreamHandler<D>\n  :",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (query, Stream) a query's handler returns an Effect",
    },
  },
  {
    id: "(stream, boolean) an action that may stream takes an Effect handler [an ambiguous stream takes a CallHandler]",
    file: "packages/plugin-api/src/action.ts",
    find: '    : Invalid<"stream: true or no stream, the same in every member of the spec">;',
    replace: "    : CallHandler<D>;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (stream, boolean) an action that may stream has no Effect handler",
    },
  },
  {
    id: "(stream, union) an action that may not stream takes a Stream handler [an ambiguous stream takes a StreamHandler]",
    file: "packages/plugin-api/src/action.ts",
    find: '    : Invalid<"stream: true or no stream, the same in every member of the spec">;',
    replace: "    : StreamHandler<D>;",
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (stream, union) an action that may not stream has no Stream handler",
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
