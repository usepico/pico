import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as Types from "effect/Types";
import {
  ActionFailed,
  ActionName,
  Actions,
  type AnyAction,
  type Call,
  CallId,
  type CallOptions,
  type CatalogEntry,
  Decision,
  Denied,
  type Frame,
  type HandlerOptions,
  type HandlerServices,
  type HookDef,
  Hooks,
  Invalid,
  type Json,
  Kernel,
  KernelApi,
  type Outcome,
  Plugin,
  PluginData,
  PluginId,
  type SetupServices,
  type Timeout,
  type Uses,
} from "@pico/kernel-api";
import { Caller, callerHandlers, Declared, streamsText, Undeclared } from "./plugins.ts";

// An action and a hook are named <plugin id>/<key>.
export const actionAndHookNames: Types.Equals<
  [typeof Caller.actions.command.name, typeof Caller.hooks.text.name],
  ["test/caller/command" & ActionName, "test/caller/text"]
> = true;

// The kernel's own hooks are pico/kernel/started and pico/kernel/action-call.
export const kernelHookNames: Types.Equals<
  [typeof KernelApi.hooks.started.name, (typeof KernelApi.hooks)["action-call"]["name"]],
  ["pico/kernel/started", "pico/kernel/action-call"]
> = true;

// pico/kernel/started carries no value.
export const startedValueIsVoid: Types.Equals<typeof KernelApi.hooks.started.value.Type, void> =
  true;

// A hook carries the description of its spec.
export const hookDescription: string = Caller.hooks.text.description;
export const hookDef: HookDef<string> = Caller.hooks.text;

// Handlers get PluginData, Hooks and Actions; a setup gets PluginData and Hooks.
export const handlerServices: Types.Equals<HandlerServices, PluginData | Hooks | Actions> = true;
export const setupServices: Types.Equals<SetupServices, PluginData | Hooks> = true;

const callOwn = Actions.call(Caller.actions.command, {});

// A plugin calls its own actions without requires: from a handler, a handler of its own hook,
// a pico/kernel/action-call handler, and a pico/kernel/started handler.
export const callsOwnActions = Plugin.define(Caller, {
  setup: () =>
    Effect.gen(function* callsOwnActions() {
      yield* Hooks.on(Caller.hooks.text, (text) => Effect.as(callOwn, text));
      yield* Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(callOwn, value));
      yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(callOwn));
      return { command: { run: () => Effect.as(callOwn, "text") }, stream: streamsText };
    }),
});

const callDeclared = Actions.call(Declared.actions.query, { text: "text" });

// A plugin calls and follows the actions of a plugin in its requires, from the same places.
export const callsDeclaredActions = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    Effect.gen(function* callsDeclaredActions() {
      yield* Hooks.on(Declared.hooks.text, (text) => Effect.as(callDeclared, text));
      yield* Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(callDeclared, value));
      yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(callDeclared));
      return {
        command: { run: () => callDeclared },
        stream: { run: () => Actions.subscribe(Declared.actions.stream, {}) },
      };
    }),
});
export const callsDeclaredFromHandler = Plugin.define(Caller, {
  requires: [Declared],
  setup: () => Effect.succeed({ command: { run: () => callDeclared }, stream: streamsText }),
});

// The services a call adds to its Effect: Actions, and Uses of the called plugin.
export const callNeeds: Types.Equals<
  Effect.Services<typeof callDeclared>,
  Actions | Uses<typeof Declared.id>
> = true;

// Actions.find needs no requires: it adds only Actions, and finds actions of any plugin.
export const findNeedsOnlyActions: Types.Equals<
  Effect.Services<ReturnType<typeof Actions.find<typeof Undeclared.actions.query>>>,
  Actions
> = true;
export const findsUndeclaredAction = Plugin.define(Caller, {
  setup: () =>
    Effect.succeed({
      command: {
        run: (_input, call) =>
          Effect.gen(function* () {
            const query = yield* Actions.find(Undeclared.actions.query);
            if (Option.isNone(query)) return "no answer";
            return yield* query.value({ text: "text" }, { under: call });
          }),
      },
      stream: streamsText,
    }),
});

// Hooks.on passes a handler's Uses on to the setup, and drops the handler services.
const keepsText = Hooks.on(Declared.hooks.text, Effect.succeed);
const callsInHookHandler = Hooks.on(Declared.hooks.text, (text) => Effect.as(callDeclared, text));
const callsInActionCallHandler = Hooks.on(KernelApi.hooks["action-call"], (value) =>
  Effect.as(callDeclared, value),
);
const callsInStartedHandler = Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(callDeclared));
export const hookHandlerAddsOnlyHooks: Types.Equals<
  Effect.Services<typeof keepsText>,
  Hooks
> = true;
export const handlerServicesStayInHandler: Types.Equals<
  Effect.Services<ReturnType<typeof Hooks.on<void, PluginData>>>,
  Hooks
> = true;
export const hookHandlerPassesUses: Types.Equals<
  Effect.Services<typeof callsInHookHandler>,
  Hooks | Uses<typeof Declared.id>
> = true;
export const actionCallHandlerPassesUses: Types.Equals<
  Effect.Services<typeof callsInActionCallHandler>,
  Hooks | Uses<typeof Declared.id>
> = true;
export const startedHandlerPassesUses: Types.Equals<
  Effect.Services<typeof callsInStartedHandler>,
  Hooks | Uses<typeof Declared.id>
> = true;

// A hook handler that takes Kernel passes Uses of pico/kernel on to the setup.
const takesKernelInStartedHandler = Hooks.on(KernelApi.hooks.started, () =>
  Effect.asVoid(Effect.service(Kernel)),
);
export const kernelInHookHandlerPassesUses: Types.Equals<
  Effect.Services<typeof takesKernelInStartedHandler>,
  Hooks | Uses<typeof KernelApi.id>
> = true;

// A pico/kernel/action-call handler passes the call on, and may block it.
const blocksDeepCalls: HandlerOptions = { after: "*", timeout: Duration.seconds(2) };
export const blocksCalls = Hooks.on(
  KernelApi.hooks["action-call"],
  ({ call, decision }) =>
    Effect.succeed({
      call,
      decision: call.chain.length > 3 ? Decision.block("too deep") : decision,
    }),
  blocksDeepCalls,
);

// A pico/kernel/started handler forks long work into the setup's scope.
export const forksIntoSetupScope = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      yield* Hooks.on(KernelApi.hooks.started, () =>
        Effect.asVoid(
          Effect.forkIn(Stream.runDrain(Actions.subscribe(Declared.actions.stream, {})), scope),
        ),
      );
      return callerHandlers;
    }),
});

// A setup gets its settings decoded, and PluginData.
export const readsSettings = Plugin.define(Caller, {
  settings: Schema.Struct({ greeting: Schema.String }),
  setup: ({ greeting }) =>
    Effect.gen(function* () {
      const dir = yield* PluginData.dir;
      return { command: { run: () => Effect.succeed(`${greeting} ${dir}`) }, stream: streamsText };
    }),
});

// A handler fails with an ActionFailed reason; a handler with no timeout in its action's spec
// may give one per input.
export const failsWithReason = Plugin.define(Declared, {
  setup: () =>
    Effect.succeed({
      query: {
        run: ({ text }) =>
          text === ""
            ? Effect.fail(new ActionFailed({ reason: new Invalid({ message: "text is empty" }) }))
            : Effect.succeed(text),
        timeout: ({ text }) => Duration.seconds(text.length),
      },
      stream: streamsText,
    }),
});

// A caller catches an ActionFailed by its reason.
export const catchesByReason = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    Effect.succeed({
      command: {
        run: () =>
          callDeclared.pipe(
            Effect.catchReason("ActionFailed", "Invalid", (invalid: Invalid) =>
              Effect.succeed(`invalid: ${invalid.message}`),
            ),
            Effect.catchReason("ActionFailed", "Denied", (denied: Denied) =>
              Effect.succeed(`denied: ${denied.message}`),
            ),
          ),
      },
      stream: streamsText,
    }),
});

// A plugin that requires pico/kernel calls, follows and lists actions by name.
const recordOutcome = (outcome: Outcome): Effect.Effect<void> => Effect.logInfo(outcome._tag);
export const callsByName = Plugin.define(Caller, {
  requires: [KernelApi],
  setup: () =>
    Effect.gen(function* callsByName() {
      yield* Hooks.on(KernelApi.hooks.started, () =>
        Effect.flatMap(Kernel.catalog, (entries) => Effect.logInfo(`${entries.length} actions`)),
      );
      yield* Hooks.on(KernelApi.hooks.started, () =>
        Effect.gen(function* () {
          const kernel = yield* Effect.serviceOption(Kernel);
          if (Option.isSome(kernel)) yield* kernel.value.call("test/declared/query", { text: "" });
        }),
      );
      yield* Hooks.on(Caller.hooks.text, (text) =>
        Effect.as(Kernel.call("test/declared/query", { text }), text),
      );
      return {
        command: {
          run: (_input, call) =>
            Effect.gen(function* () {
              const kernel = yield* Kernel;
              // settled takes no services, so a call inside it brings the Uses it needs.
              const usesKernel = yield* Effect.context<Uses<typeof KernelApi.id>>();
              const outcome = yield* kernel.call(
                "test/declared/query",
                { text: "text" },
                {
                  id: CallId.make(`${call.id}/1`),
                  under: call,
                  timeout: Duration.minutes(1),
                  settled: (settled) =>
                    settled._tag === "Failure" && settled.code === "timeout"
                      ? kernel
                          .call("test/declared/query", { text: "text" })
                          .pipe(Effect.asVoid, Effect.provideContext(usesKernel))
                      : recordOutcome(settled),
                },
              );
              return outcome._tag;
            }),
        },
        stream: {
          run: (_input, call) =>
            Kernel.subscribe("test/declared/stream", {}, { under: call }).pipe(
              Stream.filter(Schema.is(Schema.String)),
            ),
        },
      };
    }),
});

// Calling by name adds Kernel and Uses of pico/kernel; the call answers with an Outcome and fails
// only with what settled fails with.
const byName = Kernel.call("test/declared/query", { text: "text" });
export const byNameNeeds: Types.Equals<
  Effect.Services<typeof byName>,
  Kernel | Uses<typeof KernelApi.id>
> = true;
export const followByNameNeeds: Types.Equals<
  Stream.Services<ReturnType<typeof Kernel.subscribe>>,
  Kernel | Uses<typeof KernelApi.id>
> = true;
export const catalogNeeds: Types.Equals<
  Effect.Services<typeof Kernel.catalog>,
  Kernel | Uses<typeof KernelApi.id>
> = true;
export const byNameAnswersOutcome: Types.Equals<
  Effect.Success<ReturnType<typeof Kernel.call>>,
  Outcome
> = true;
export const byNameFailsOnlyInSettled: Types.Equals<Effect.Error<typeof byName>, never> = true;
export const settledFailureIsTheCallsFailure: Types.Equals<
  Effect.Error<ReturnType<typeof Kernel.call<Timeout>>>,
  Timeout
> = true;
export const catalogListsEntries: Types.Equals<
  Effect.Success<typeof Kernel.catalog>,
  ReadonlyArray<CatalogEntry>
> = true;

// A catalog entry is plain data.
export const catalogEntryIsData: Types.Equals<
  keyof CatalogEntry,
  "name" | "plugin" | "kind" | "description" | "input" | "stream"
> = true;

// A call carries its id, its action, the plugin that made it, and the chain of calls above it.
const parent: Frame = {
  id: CallId.make("r7"),
  action: ActionName.make("test/caller/command"),
  by: PluginId.make("test/caller"),
};
export const nestedCall: Call = {
  id: CallId.make("r7/1"),
  action: ActionName.make("test/declared/query"),
  by: PluginId.make("test/caller"),
  chain: [parent],
};
export const callOptions: CallOptions = { timeout: Duration.seconds(30), under: nestedCall };
export const anyAction: AnyAction = Declared.actions.query;
export const json: Json = { text: "text", done: false };
