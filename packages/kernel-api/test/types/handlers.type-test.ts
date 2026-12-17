// Compiled by `bun run typecheck` and never run.
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Action, Actions, type AnyAction, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { answersText, Caller, Declared, recordsEntries, streamsText } from "./plugins.ts";

// A setup returns one handler for each action, keyed by the action's key.
export const missingHandler = Plugin.define(Caller, {
  // @ts-expect-error handlers: one missing
  setup: () => Effect.succeed({ stream: streamsText }),
});
export const handlerKeyedByName = Plugin.define(Caller, {
  // @ts-expect-error handlers: keyed by name
  setup: () => Effect.succeed({ "test/caller/command": answersText, stream: streamsText }),
});

// A setup returns no handler for a key that has no action.
export const extraHandler = Plugin.define(Caller, {
  setup: () =>
    // @ts-expect-error handlers: an extra key
    Effect.succeed({ command: answersText, stream: streamsText, typo: answersText }),
});
declare const withOrWithoutExtra:
  | { command: typeof answersText; stream: typeof streamsText }
  | { command: typeof answersText; stream: typeof streamsText; typo: typeof answersText };
export const extraHandlerInUnion = Plugin.define(Caller, {
  // @ts-expect-error handlers: in one member of a union, an extra key
  setup: () => Effect.succeed(withOrWithoutExtra),
});
declare const extraOnOnePath: boolean;
export const extraHandlerOnOnePath = Plugin.define(Caller, {
  setup: () =>
    // @ts-expect-error handlers: on one return path, an extra key
    Effect.sync(() =>
      extraOnOnePath
        ? { command: answersText, stream: streamsText }
        : { command: answersText, stream: streamsText, typo: answersText },
    ),
});
const NoActions = Plugin.api("test/no-actions", {});
export const handlerWithoutActions = Plugin.define(NoActions, {
  setup: () =>
    // @ts-expect-error handlers: any key on a plugin with no actions
    Effect.succeed({ command: answersText }),
});

// A handler fails only with ActionFailed, so one that runs a "fail" hook handles HookFailed.
// @effect-diagnostics missingEffectError:off
export const leaksHookFailed = Plugin.define(Caller, {
  setup: () =>
    // @ts-expect-error handler error: HookFailed from a "fail" hook
    Effect.succeed({
      command: { run: () => Hooks.run(Caller.hooks.checked, "text") },
      stream: streamsText,
    }),
});
// @effect-diagnostics missingEffectError:error

// A handler has run and, for an action with no fixed timeout, timeout; nothing else, such as render.
export const renderOnHandler = Plugin.define(Caller, {
  setup: () =>
    // @ts-expect-error handler field: render
    Effect.succeed({
      command: { ...answersText, render: (text: string) => text },
      stream: streamsText,
    }),
});
export const renderOnStreamHandler = Plugin.define(Caller, {
  setup: () =>
    // @ts-expect-error stream handler field: render
    Effect.succeed({
      command: answersText,
      stream: { ...streamsText, render: (text: string) => text },
    }),
});

// A handler answers with its action's output type.
export const wrongOutput = Plugin.define(Declared, {
  setup: () =>
    // @ts-expect-error handler output: a number for a string
    Effect.gen(function* () {
      const record = yield* recordsEntries;
      return {
        query: { run: ({ text }) => Effect.succeed(text.length) },
        record,
        stream: streamsText,
      };
    }),
});

// A handler gives a timeout per input only when its action's spec fixes none.
const FixedTimeout = Plugin.api("test/fixed-timeout", {
  actions: {
    command: Action.command({
      description: "Answer.",
      timeout: Duration.minutes(30),
      output: Schema.String,
    }),
  },
});
export const timeoutNextToFixed = Plugin.define(FixedTimeout, {
  setup: () =>
    // @ts-expect-error handler timeout: next to a fixed one
    Effect.succeed({ command: { ...answersText, timeout: () => Duration.minutes(5) } }),
});
declare const maybeTimeout: { readonly timeout?: Duration.Duration };
const MaybeFixedTimeout = Plugin.api("test/maybe-fixed-timeout", {
  actions: {
    command: Action.command({ ...maybeTimeout, description: "Answer.", output: Schema.String }),
  },
});
export const timeoutNextToMaybeFixed = Plugin.define(MaybeFixedTimeout, {
  setup: () =>
    // @ts-expect-error handler timeout: next to a maybe fixed one
    Effect.succeed({ command: { ...answersText, timeout: () => Duration.minutes(5) } }),
});
interface CommandSpec {
  readonly description: string;
  readonly output: typeof Schema.String;
}
declare const specMaybeTimed: CommandSpec | (CommandSpec & { readonly timeout: Duration.Duration });
const UnionFixedTimeout = Plugin.api("test/union-fixed-timeout", {
  actions: { command: Action.command(specMaybeTimed) },
});
export const timeoutNextToUnionFixed = Plugin.define(UnionFixedTimeout, {
  setup: () =>
    // @ts-expect-error handler timeout: next to a union's fixed one
    Effect.succeed({ command: { ...answersText, timeout: () => Duration.minutes(5) } }),
});

// A stream query's handler returns an Effect of a Stream and has no timeout; the handler of an
// action that does not stream returns an Effect of its output.
export const timeoutOnStreamHandler = Plugin.define(Caller, {
  setup: () =>
    // @ts-expect-error stream handler: a timeout
    Effect.succeed({
      command: answersText,
      stream: { ...streamsText, timeout: () => Duration.minutes(5) },
    }),
});
export const effectForStream = Plugin.define(Caller, {
  // @ts-expect-error stream handler: an Effect
  setup: () => Effect.succeed({ command: answersText, stream: answersText }),
});
export const streamHandlerForCommand = Plugin.define(Caller, {
  // @ts-expect-error command handler: a Stream
  setup: () => Effect.succeed({ command: streamsText, stream: streamsText }),
});
declare const streaming: boolean;
const MaybeStream = Plugin.api("test/maybe-stream", {
  actions: {
    query: Action.query({ description: "Answer.", stream: streaming, output: Schema.String }),
  },
});
export const effectForMaybeStream = Plugin.define(MaybeStream, {
  // @ts-expect-error stream handler: for an action that may stream, an Effect
  setup: () => Effect.succeed({ query: answersText }),
});
declare const specMaybeStreaming:
  | { readonly description: string; readonly output: typeof Schema.String }
  | { readonly description: string; readonly output: typeof Schema.String; readonly stream: true };
const UnionStream = Plugin.api("test/union-stream", {
  actions: { query: Action.query(specMaybeStreaming) },
});
export const streamForMaybeQuery = Plugin.define(UnionStream, {
  // @ts-expect-error stream handler: a Stream for an action that may not stream
  setup: () => Effect.succeed({ query: streamsText }),
});

// Actions.call and Actions.find take an action that does not stream; Actions.subscribe takes one
// that does.
// @ts-expect-error Actions.call: a stream query
export const callsStream = Actions.call(Declared.actions.stream, {});
// @ts-expect-error Actions.find: a stream query
export const findsStream = Actions.find(Declared.actions.stream);
// @ts-expect-error Actions.subscribe: a query
export const subscribesQuery = Actions.subscribe(Declared.actions.query, { text: "text" });
declare const mayStream: AnyAction;
// @ts-expect-error Actions.call: an action that may stream
export const callsMaybeStream = Actions.call(mayStream, {});

// A found action takes its action's input.
export const foundWithWrongInput = Actions.find(Declared.actions.query).pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.succeed("no answer"),
      // @ts-expect-error found action: wrong input
      onSome: (query) => query({ txt: "text" }),
    }),
  ),
);

// A timeout in call options or handler options is a Duration.
export const numberCallTimeout = Actions.call(
  Declared.actions.query,
  { text: "text" },
  // @ts-expect-error call options timeout: a number
  { timeout: 60_000 },
);
export const numberHandlerTimeout = Hooks.on(
  Declared.hooks.text,
  Effect.succeed,
  // @ts-expect-error handler options timeout: a number
  { stage: "extend", timeout: 10_000 },
);

// A handler names its stage, and nothing else orders it.
// @ts-expect-error handler options: missing
export const noOptions = Hooks.on(Declared.hooks.text, Effect.succeed);
export const noStage = Hooks.on(
  Declared.hooks.text,
  Effect.succeed,
  // @ts-expect-error handler options: no stage
  {},
);
export const unknownStage = Hooks.on(
  Declared.hooks.text,
  Effect.succeed,
  // @ts-expect-error handler options: a stage that is not one of the four
  { stage: "first" },
);
export const checkStage = Hooks.on(
  Declared.hooks.text,
  Effect.succeed,
  // @ts-expect-error handler options: check, the old name of final
  { stage: "check" },
);
export const stageWithBefore = Hooks.on(Declared.hooks.text, Effect.succeed, {
  stage: "extend",
  // @ts-expect-error handler options: before
  before: "*",
});
export const stageWithAfter = Hooks.on(Declared.hooks.text, Effect.succeed, {
  stage: "extend",
  // @ts-expect-error handler options: after
  after: ["test/caller"],
});

// Hooks.run takes the hook and its value, and no options.
export const runWithOptions = Hooks.run(
  Declared.hooks.text,
  "text",
  // @ts-expect-error Hooks.run: options
  { stage: "extend", timeout: Duration.seconds(1) },
);

// A hook handler returns the hook's value type.
export const hookHandlerReturnsOther = Hooks.on(
  Declared.hooks.text,
  (text) =>
    // @ts-expect-error hook handler: another type
    Effect.succeed(text.length),
  { stage: "extend" },
);
export const actionCallHandlerReturnsOutcome = Hooks.on(
  KernelApi.hooks["action-call"],
  ({ decision }) =>
    // @ts-expect-error action-call handler: an outcome
    Effect.succeed({ _tag: "Success", output: decision }),
  { stage: "extend" },
);

// A hook handler gets the handler services, not the setup's Scope.
// @effect-diagnostics missingEffectContext:off
export const hookHandlerNeedsScope = Hooks.on(
  Declared.hooks.text,
  (text) =>
    // @ts-expect-error hook handler: the setup's Scope
    Effect.as(
      Effect.addFinalizer(() => Effect.logInfo("the text hook handler ended")),
      text,
    ),
  { stage: "extend" },
);
// @effect-diagnostics missingEffectContext:error

// Interruption is not a reason of ActionFailed; an interrupted call is interrupted.
export const catchesInterrupted = Actions.call(Declared.actions.query, { text: "text" }).pipe(
  // @ts-expect-error ActionFailed reason: Interrupted
  Effect.catchReason("ActionFailed", "Interrupted", () => Effect.succeed("interrupted")),
);
