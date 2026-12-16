// Compiled by `bun run typecheck` and never run.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { Action, Actions, Hooks, KernelApi, Plugin, type PluginName } from "@usepico/kernel-api";
import {
  answersText,
  Caller,
  callerHandlers,
  Declared,
  streamsText,
  Undeclared,
} from "./plugins.ts";

const callUndeclared = Actions.call(Undeclared.actions.query, { text: "text" });
const callsUndeclared = { run: () => callUndeclared };
// record answers with {}, so a case that records has no answer to use.
const recordUndeclared = (entry: string) => Actions.call(Undeclared.actions.record, { entry });

// @effect-diagnostics missingEffectContext:off

// A handler's run cannot call an action of a plugin missing from requires.
export const undeclaredCallInRun = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error undeclared call in run
    Effect.succeed({ command: callsUndeclared, stream: streamsText }),
});

// A stream handler cannot follow an action of a plugin missing from requires.
export const undeclaredSubscribeInRun = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error undeclared subscribe in run
    Effect.succeed({
      command: answersText,
      stream: { run: () => Actions.subscribe(Undeclared.actions.stream, {}) },
    }),
});

// A handler of a plugin's hook cannot call an action of a plugin missing from requires.
export const undeclaredCallInHookHandler = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error undeclared call in a hook handler
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(recordUndeclared(text), text), {
        stage: "extend",
      }),
      callerHandlers,
    ),
});

// A pico/kernel/action-call handler cannot call an action of a plugin missing from requires.
export const undeclaredCallInActionCallHandler = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error undeclared call in an action-call handler
    Effect.as(
      Hooks.on(
        KernelApi.hooks["action-call"],
        (value) => Effect.as(recordUndeclared(value.call.action), value),
        { stage: "extend" },
      ),
      callerHandlers,
    ),
});

// Work a pico/kernel/started handler forks cannot call an action of a plugin missing from requires.
export const undeclaredCallInStartedWork = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error undeclared call in work a started handler forks
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      yield* Hooks.on(
        KernelApi.hooks.started,
        () => Effect.asVoid(Effect.forkIn(recordUndeclared("started"), scope)),
        { stage: "extend" },
      );
      return callerHandlers;
    }),
});

// A setup calls no action, not even of a plugin in its requires, nor in work it forks or in its
// finalizers.
export const undeclaredCallInSetup = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error undeclared call in setup
    Effect.as(recordUndeclared("set up"), callerHandlers),
});
const recordDeclared = (entry: string) => Actions.call(Declared.actions.record, { entry });
const NoActions = Plugin.api("test/no-actions", {});
export const declaredCallInSetup = Plugin.define(NoActions, {
  requires: [Declared],
  // @ts-expect-error setup: a call to a declared plugin
  setup: () => Effect.asVoid(recordDeclared("set up")),
});
export const declaredCallForkedInSetup = Plugin.define(NoActions, {
  requires: [Declared],
  // @ts-expect-error setup: a call in forked work
  setup: () => Effect.asVoid(Effect.forkScoped(recordDeclared("set up"))),
});
export const declaredCallInSetupFinalizer = Plugin.define(NoActions, {
  requires: [Declared],
  // @ts-expect-error setup: a call in a finalizer
  setup: () => Effect.addFinalizer(() => Effect.ignore(recordDeclared("stopped"), { log: "Warn" })),
});

// The Actions and Hooks services check requires as their static functions do.
export const undeclaredCallThroughActions = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error undeclared call through the Actions service
    Effect.succeed({
      command: {
        run: () =>
          Effect.gen(function* () {
            const actions = yield* Actions;
            return yield* actions.call(Undeclared.actions.query, { text: "text" });
          }),
      },
      stream: streamsText,
    }),
});
export const undeclaredSubscribeThroughActions = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error undeclared subscribe through the Actions service
    Effect.succeed({
      command: answersText,
      stream: {
        run: () =>
          Effect.flatMap(Actions, (actions) => actions.subscribe(Undeclared.actions.stream, {})),
      },
    }),
});
export const undeclaredCallThroughHooks = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error undeclared call in a handler registered through the Hooks service
    Effect.gen(function* () {
      const hooks = yield* Hooks;
      yield* hooks.on(Declared.hooks.text, (text) => Effect.as(recordUndeclared(text), text), {
        stage: "extend",
      });
      return callerHandlers;
    }),
});

// An action whose plugin name is any PluginName belongs to no plugin in requires.
declare const widenedQuery: Omit<typeof Declared.actions.query, "plugin"> & {
  readonly plugin: PluginName;
};
export const callToWidenedAction = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error call to an action with a widened plugin name
    Effect.succeed({
      command: { run: () => Actions.call(widenedQuery, { text: "text" }) },
      stream: streamsText,
    }),
});

// requires is one tuple of plugin APIs whose names are known at compile time.
const wideRequires: Array<typeof Declared | typeof Undeclared> = [Declared];
export const requiresWideArray = Plugin.define(Caller, {
  // @ts-expect-error requires: an array type
  requires: wideRequires,
  setup: () => Effect.succeed({ command: callsUndeclared, stream: streamsText }),
});
declare const declaredOrUndeclared: typeof Declared | typeof Undeclared;
export const requiresUnionElement = Plugin.define(Caller, {
  // @ts-expect-error requires: a union element
  requires: [declaredOrUndeclared],
  setup: () => Effect.succeed({ command: callsUndeclared, stream: streamsText }),
});
declare const declaredOrBoth:
  | readonly [typeof Declared]
  | readonly [typeof Declared, typeof Undeclared];
export const requiresTupleUnion = Plugin.define(Caller, {
  // @ts-expect-error requires: a union of tuples
  requires: declaredOrBoth,
  setup: () => Effect.succeed({ command: callsUndeclared, stream: streamsText }),
});

const answer = Action.command({ description: "Answer.", output: Schema.String });

// A plugin's own name is known at compile time, so it cannot stand for another plugin.
declare const anyName: string;
const AnyName = Plugin.api(anyName, { actions: { command: answer } });
// @ts-expect-error own name: any string
export const ownNameAnyString = Plugin.define(AnyName, {
  setup: () => Effect.succeed({ command: callsUndeclared }),
});
declare const undeclaredLikeName: `test/undecl${string}`;
const PatternName = Plugin.api(undeclaredLikeName, { actions: { command: answer } });
// @ts-expect-error own name: a pattern
export const ownNamePattern = Plugin.define(PatternName, {
  setup: () => Effect.succeed({ command: callsUndeclared }),
});
export const requiresPatternName = Plugin.define(Caller, {
  // @ts-expect-error requires: a name pattern
  requires: [PatternName],
  setup: () => Effect.succeed({ command: callsUndeclared, stream: streamsText }),
});

// @effect-diagnostics missingEffectContext:error

// Plugin.define has no optional; a plugin finds an action it may lack with Actions.find.
export const optionalOnDefine = Plugin.define(NoActions, {
  // @ts-expect-error optional: on Plugin.define
  optional: [Undeclared],
  setup: () => Effect.void,
});
const optionsWithOptional = { optional: [Undeclared], setup: () => Effect.void };
// @ts-expect-error optional: in an options variable
export const optionalInVariable = Plugin.define(NoActions, optionsWithOptional);
