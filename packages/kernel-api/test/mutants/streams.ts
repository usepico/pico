const handlers = "packages/kernel-api/test/types/handlers.type-test.ts";
const specs = "packages/kernel-api/test/types/specs.type-test.ts";

export default [
  {
    id: "kernel-api: (stream, command) a command streams [CommandSpec takes stream]",
    file: "packages/kernel-api/src/action.ts",
    find: "  readonly stream?: never;",
    replace: "  readonly stream?: boolean;",
    catcher: { typecheck: specs, line: "// @ts-expect-error stream: a command" },
  },
  {
    id: "kernel-api: (stream, timeout) a stream query declares a fixed timeout [StreamSpec takes timeout]",
    file: "packages/kernel-api/src/action.ts",
    find: "  readonly stream: true;\n  readonly timeout?: never;",
    replace: "  readonly stream: true;\n  readonly timeout?: Duration.Duration;",
    catcher: { typecheck: specs, line: "// @ts-expect-error stream: a fixed timeout" },
  },
  {
    id: "kernel-api: (stream, handler timeout) a stream query handler computes a timeout [StreamHandler takes timeout]",
    file: "packages/kernel-api/src/action.ts",
    find: "  ) => Stream.Stream<OutputOf<D>, ActionFailed, HandlerServices | R>;\n  readonly timeout?: never;",
    replace:
      "  ) => Stream.Stream<OutputOf<D>, ActionFailed, HandlerServices | R>;\n  readonly timeout?: (input: InputOf<D>) => Duration.Duration;",
    catcher: { typecheck: handlers, line: "// @ts-expect-error stream handler: a timeout" },
  },
  {
    id: "kernel-api: (stream, Effect) a stream query handler returns an Effect [every handler is a CallHandler]",
    file: "packages/kernel-api/src/action.ts",
    find: "    ? StreamHandler<D, R>\n",
    replace: "    ? CallHandler<D, R>\n",
    catcher: { typecheck: handlers, line: "// @ts-expect-error stream handler: an Effect" },
  },
  {
    id: "kernel-api: (non-stream, Stream) the handler of an action that does not stream returns a Stream [a non-stream action takes a StreamHandler]",
    file: "packages/kernel-api/src/action.ts",
    find: "  ? CallHandler<D, R>\n  :",
    replace: "  ? StreamHandler<D, R>\n  :",
    catcher: { typecheck: handlers, line: "// @ts-expect-error command handler: a Stream" },
  },
  {
    id: "kernel-api: (stream, boolean) an action that may stream takes an Effect handler [an ambiguous stream takes a CallHandler]",
    file: "packages/kernel-api/src/action.ts",
    find: '    : Invalid<"stream: true or no stream, the same in every member of the spec">;',
    replace: "    : CallHandler<D, R>;",
    catcher: {
      typecheck: handlers,
      line: "// @ts-expect-error stream handler: for an action that may stream, an Effect",
    },
  },
  {
    id: "kernel-api: (stream, union) an action that may not stream takes a Stream handler [an ambiguous stream takes a StreamHandler]",
    file: "packages/kernel-api/src/action.ts",
    find: '    : Invalid<"stream: true or no stream, the same in every member of the spec">;',
    replace: "    : StreamHandler<D, R>;",
    catcher: {
      typecheck: handlers,
      line: "// @ts-expect-error stream handler: a Stream for an action that may not stream",
    },
  },
  {
    id: "kernel-api: (stream, Actions.call) a plugin calls a stream query [call takes any action]",
    file: "packages/kernel-api/src/actions.ts",
    find: "  static override readonly call = <D extends CallableAction>(",
    replace:
      "  static override readonly call = <D extends AnyAction & CallableAction | StreamAction>(",
    catcher: { typecheck: handlers, line: "// @ts-expect-error Actions.call: a stream query" },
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
    catcher: { typecheck: handlers, line: "// @ts-expect-error Actions.find: a stream query" },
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
    catcher: { typecheck: handlers, line: "// @ts-expect-error Actions.subscribe: a query" },
  },
  {
    id: "kernel-api: (stream) a stream query's ActionDef says it does not stream [stream defaults to false]",
    file: "packages/kernel-api/src/action.ts",
    find: '  readonly stream: Field<S, "stream", false>;',
    replace: "  readonly stream: false;",
    catcher: { typecheck: handlers, line: "// @ts-expect-error stream handler: an Effect" },
  },
];
