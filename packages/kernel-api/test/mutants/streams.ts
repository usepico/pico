const misuses = "packages/kernel-api/test/misuses.ts";

export default [
  {
    id: "kernel-api: (stream, command) a command streams [CommandSpec takes stream]",
    file: "packages/kernel-api/src/action.ts",
    find: "  readonly stream?: never;",
    replace: "  readonly stream?: boolean;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (stream, command) only a query streams",
    },
  },
  {
    id: "kernel-api: (stream, timeout) a stream query declares a fixed timeout [StreamSpec takes timeout]",
    file: "packages/kernel-api/src/action.ts",
    find: "  readonly stream: true;\n  readonly timeout?: never;",
    replace: "  readonly stream: true;\n  readonly timeout?: Duration.Duration;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (stream, timeout) a stream query has no timeout",
    },
  },
  {
    id: "kernel-api: (stream, render) a stream query handler renders [StreamHandler takes render]",
    file: "packages/kernel-api/src/action.ts",
    find: "  readonly render?: never;",
    replace: "  readonly render?: (output: OutputOf<D>) => string;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (stream, render) a stream query has no render",
    },
  },
  {
    id: "kernel-api: (stream, handler timeout) a stream query handler computes a timeout [StreamHandler takes timeout]",
    file: "packages/kernel-api/src/action.ts",
    find: "  readonly render?: never;\n  readonly timeout?: never;",
    replace:
      "  readonly render?: never;\n  readonly timeout?: (input: InputOf<D>) => Duration.Duration;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (stream, handler timeout) a stream query has no timeout",
    },
  },
  {
    id: "kernel-api: (stream, Effect) a stream query handler returns an Effect [every handler is a CallHandler]",
    file: "packages/kernel-api/src/action.ts",
    find: "    ? StreamHandler<D, R>\n",
    replace: "    ? CallHandler<D, R>\n",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (stream, Effect) a stream query's handler returns a Stream",
    },
  },
  {
    id: "kernel-api: (query, Stream) a query handler returns a Stream [a query takes a StreamHandler]",
    file: "packages/kernel-api/src/action.ts",
    find: "  ? CallHandler<D, R>\n  :",
    replace: "  ? StreamHandler<D, R>\n  :",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (query, Stream) a query's handler returns an Effect",
    },
  },
  {
    id: "kernel-api: (stream, boolean) an action that may stream takes an Effect handler [an ambiguous stream takes a CallHandler]",
    file: "packages/kernel-api/src/action.ts",
    find: '    : Invalid<"stream: true or no stream, the same in every member of the spec">;',
    replace: "    : CallHandler<D, R>;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (stream, boolean) an action that may stream has no Effect handler",
    },
  },
  {
    id: "kernel-api: (stream, union) an action that may not stream takes a Stream handler [an ambiguous stream takes a StreamHandler]",
    file: "packages/kernel-api/src/action.ts",
    find: '    : Invalid<"stream: true or no stream, the same in every member of the spec">;',
    replace: "    : StreamHandler<D, R>;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (stream, union) an action that may not stream has no Stream handler",
    },
  },
  {
    id: "kernel-api: (stream, Actions.call) a plugin calls a stream query [call takes any action]",
    file: "packages/kernel-api/src/actions.ts",
    find: "  static override readonly call = <D extends CallableAction>(",
    replace:
      "  static override readonly call = <D extends AnyAction & CallableAction | StreamAction>(",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (stream, Actions.call) Actions.call cannot call a stream query",
    },
  },
  {
    id: "kernel-api: (stream, Actions.find) a plugin finds a stream query [find takes any action]",
    file: "packages/kernel-api/src/actions.ts",
    find: "  static readonly find = <D extends CallableAction>(action: D) =>",
    replace: "  static readonly find = <D extends CallableAction | StreamAction>(action: D) =>",
    also: [
      {
        find: "  readonly find: <D extends CallableAction>(",
        replace: "  readonly find: <D extends CallableAction | StreamAction>(",
      },
      {
        find: "type CallAction<D extends CallableAction> = (",
        replace: "type CallAction<D extends AnyAction> = (",
      },
      {
        find: 'import type { CallableAction, InputOf, OutputOf, StreamAction } from "./action.ts";',
        replace:
          'import type { AnyAction, CallableAction, InputOf, OutputOf, StreamAction } from "./action.ts";',
      },
    ],
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (stream, Actions.find) Actions.find cannot find a stream query to call",
    },
  },
  {
    id: "kernel-api: (stream, Actions.subscribe) a plugin subscribes to a query [subscribe takes any action]",
    file: "packages/kernel-api/src/actions.ts",
    find: "  static readonly subscribe = <D extends StreamAction>(",
    replace: "  static readonly subscribe = <D extends StreamAction | CallableAction>(",
    also: [
      {
        find: "  readonly subscribe: <D extends StreamAction>(",
        replace: "  readonly subscribe: <D extends StreamAction | CallableAction>(",
      },
    ],
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (stream, Actions.subscribe) Actions.subscribe follows only a stream query",
    },
  },
  {
    id: "kernel-api: (stream) a stream query's ActionDef says it does not stream [stream defaults to false]",
    file: "packages/kernel-api/src/action.ts",
    find: '  readonly stream: Field<S, "stream", false>;',
    replace: "  readonly stream: false;",
    catcher: {
      typecheck: misuses,
      line: "// @ts-expect-error (stream, Effect) a stream query's handler returns a Stream",
    },
  },
];
