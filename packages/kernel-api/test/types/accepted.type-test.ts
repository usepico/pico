// Compiled by `bun run typecheck` and never run.
import type * as Context from "effect/Context";
import type * as Brand from "effect/Brand";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as Types from "effect/Types";
import {
  Action,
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
  Hook,
  type HookDef,
  HookFailed,
  Hooks,
  Invalid,
  type Json,
  Kernel,
  KernelApi,
  type Outcome,
  Paths,
  Plugin,
  PluginName,
  type SetupServices,
  Stage,
  type Timeout,
  type Uses,
} from "@usepico/kernel-api";
import {
  Caller,
  Declared,
  recordByName,
  recordsEntries,
  streamsText,
  Undeclared,
  warnOnFailure,
} from "./plugins.ts";

// An action and a hook are named <plugin name>/<key>.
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

// Handlers get Paths, Hooks and Actions; a setup gets Paths and Hooks.
export const handlerServices: Types.Equals<HandlerServices, Paths | Hooks | Actions> = true;
export const setupServices: Types.Equals<SetupServices, Paths | Hooks> = true;

const Recorder = Plugin.api("test/recorder", {
  actions: {
    record: Action.command({
      description: "Record a text.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({}),
    }),
    texts: Action.query({
      description: "List the recorded texts.",
      output: Schema.Array(Schema.String),
    }),
    count: Action.query({ description: "Count the recorded texts.", output: Schema.Int }),
  },
  hooks: {
    text: Hook.define({
      description: "Runs with a text; a handler may rewrite it.",
      value: Schema.String,
      onFailure: "skip",
    }),
  },
});
// record answers with {}, so a case that records has no answer to use.
const recordOwn = (text: string) => Actions.call(Recorder.actions.record, { text });

// A plugin calls its own actions without requires: from a handler, a handler of its own hook,
// a pico/kernel/action-call handler, and a pico/kernel/started handler.
export const callsOwnActions = Plugin.define(Recorder, {
  setup: () =>
    Effect.gen(function* callsOwnActions() {
      const texts = yield* Ref.make<ReadonlyArray<string>>([]);
      yield* Hooks.on(Recorder.hooks.text, (text) => Effect.as(recordOwn(text), text), {
        stage: "extend",
      });
      yield* Hooks.on(
        KernelApi.hooks["action-call"],
        (value) => Effect.as(recordOwn(value.call.action), value),
        { stage: "extend" },
      );
      yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(recordOwn("started")), {
        stage: "extend",
      });
      return {
        record: {
          run: ({ text }) =>
            Effect.as(
              Ref.update(texts, (all) => [...all, text]),
              {},
            ),
        },
        texts: { run: () => Ref.get(texts) },
        count: {
          run: () => Effect.map(Actions.call(Recorder.actions.texts, {}), (all) => all.length),
        },
      };
    }),
});

const callDeclared = Actions.call(Declared.actions.query, { text: "text" });
const recordDeclared = (entry: string) => Actions.call(Declared.actions.record, { entry });

// A plugin calls the actions of a plugin in its requires from a handler of that plugin's text
// hook, a pico/kernel/action-call handler, a pico/kernel/started handler and a command handler,
// and follows its stream from a stream handler.
export const callsDeclaredActions = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    Effect.gen(function* callsDeclaredActions() {
      yield* Hooks.on(Declared.hooks.text, (text) => Effect.as(recordDeclared(text), text), {
        stage: "extend",
      });
      yield* Hooks.on(
        KernelApi.hooks["action-call"],
        (value) => Effect.as(recordDeclared(value.call.action), value),
        { stage: "extend" },
      );
      yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(recordDeclared("started")), {
        stage: "extend",
      });
      return {
        command: {
          run: (_input, call) =>
            Actions.call(Declared.actions.query, { text: "text" }, { under: call }),
        },
        stream: { run: () => Actions.subscribe(Declared.actions.stream, {}) },
      };
    }),
});
export const callsDeclaredFromHandler = Plugin.define(Caller, {
  requires: [Declared],
  setup: () => Effect.succeed({ command: { run: () => callDeclared }, stream: streamsText }),
});

// A handler calls a plugin in its requires through the Actions service as well.
export const callsDeclaredThroughActionsService = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    Effect.succeed({
      command: {
        run: () =>
          Effect.gen(function* () {
            const actions = yield* Actions;
            return yield* actions.call(Declared.actions.query, { text: "text" });
          }),
      },
      stream: streamsText,
    }),
});

// A handler runs its plugin's hook and gets the value the last hook handler returned.
const runTextHook = Hooks.run(Caller.hooks.text, "text");
export const hookRunAnswersValue: Types.Equals<Effect.Success<typeof runTextHook>, string> = true;
export const answersWithHookValue = Plugin.define(Caller, {
  setup: () => Effect.succeed({ command: { run: () => runTextHook }, stream: streamsText }),
});

// A hook's failure policy is in its type: Hooks.run on a "skip" hook cannot fail, and on a "fail"
// hook it fails with HookFailed, which a handler maps to ActionFailed.
export const hookPolicies: Types.Equals<
  [typeof Caller.hooks.text.onFailure, typeof Caller.hooks.checked.onFailure],
  ["skip", "fail"]
> = true;
const runCheckedHook = Hooks.run(Caller.hooks.checked, "text");
export const skipHookRunCannotFail: Types.Equals<Effect.Error<typeof runTextHook>, never> = true;
export const failHookRunFailsWithHookFailed: Types.Equals<
  Effect.Error<typeof runCheckedHook>,
  HookFailed
> = true;
export const mapsHookFailed = Plugin.define(Caller, {
  setup: () =>
    Effect.succeed({
      command: {
        run: () => Effect.mapError(runCheckedHook, (error) => ActionFailed.failed(error.message)),
      },
      stream: streamsText,
    }),
});
export const hookFailedFields: Types.Equals<
  [HookFailed["hook"], HookFailed["plugin"], HookFailed["message"]],
  [string & Brand.Brand<"HookName">, PluginName, string]
> = true;

// The services a call adds to its Effect: Actions, and Uses of the called plugin.
export const callNeeds: Types.Equals<
  Effect.Services<typeof callDeclared>,
  Actions | Uses<typeof Declared.name>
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
const keepsText = Hooks.on(Declared.hooks.text, Effect.succeed, { stage: "extend" });
const callsInHookHandler = Hooks.on(
  Declared.hooks.text,
  (text) => Effect.as(recordDeclared(text), text),
  { stage: "extend" },
);
const callsInActionCallHandler = Hooks.on(
  KernelApi.hooks["action-call"],
  (value) => Effect.as(recordDeclared(value.call.action), value),
  { stage: "extend" },
);
const callsInStartedHandler = Hooks.on(
  KernelApi.hooks.started,
  () => Effect.asVoid(recordDeclared("started")),
  { stage: "extend" },
);
const keepsDecision = Hooks.on(KernelApi.hooks["action-call"], Effect.succeed, { stage: "extend" });
export const hookHandlerAddsOnlyHooks: Types.Equals<
  Effect.Services<typeof keepsText>,
  Hooks
> = true;
export const actionCallHandlerAddsOnlyHooks: Types.Equals<
  Effect.Services<typeof keepsDecision>,
  Hooks
> = true;
export const handlerServicesStayInHandler: Types.Equals<
  Effect.Services<ReturnType<typeof Hooks.on<void, Paths>>>,
  Hooks
> = true;
export const hookHandlerPassesUses: Types.Equals<
  Effect.Services<typeof callsInHookHandler>,
  Hooks | Uses<typeof Declared.name>
> = true;
export const actionCallHandlerPassesUses: Types.Equals<
  Effect.Services<typeof callsInActionCallHandler>,
  Hooks | Uses<typeof Declared.name>
> = true;
export const startedHandlerPassesUses: Types.Equals<
  Effect.Services<typeof callsInStartedHandler>,
  Hooks | Uses<typeof Declared.name>
> = true;

// A hook handler that takes Kernel passes Uses of pico/kernel on to the setup. The handler only
// takes Kernel: a method call would add Uses<pico/kernel> itself and prove nothing about the
// service.
const takesKernelInStartedHandler = Hooks.on(
  KernelApi.hooks.started,
  () => Effect.asVoid(Effect.service(Kernel)),
  { stage: "extend" },
);
export const kernelInHookHandlerPassesUses: Types.Equals<
  Effect.Services<typeof takesKernelInStartedHandler>,
  Hooks | Uses<typeof KernelApi.name>
> = true;

// A handler names its stage, and may set a timeout.
export const stages: ReadonlyArray<Stage> = Stage.order.map(({ stage }) => stage);
export const stageNames: Types.Equals<Stage, "init" | "extend" | "filter" | "check"> = true;

// A pico/kernel/action-call handler passes the call on, and may block it.
const blocksDeepCalls: HandlerOptions = { stage: "filter", timeout: Duration.seconds(2) };
export const blocksCalls = Hooks.on(
  KernelApi.hooks["action-call"],
  ({ call, decision }) =>
    Effect.succeed({
      call,
      decision: call.chain.length > 3 ? Decision.block("too deep") : decision,
    }),
  blocksDeepCalls,
);

// A pico/kernel/started handler forks long work into the setup's scope: here, following a stream
// to keep the latest text, which a handler reads.
export const forksIntoSetupScope = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const latestText = yield* Ref.make("");
      const keepLatestText = Effect.scoped(
        Effect.flatMap(Actions.subscribe(Declared.actions.stream, {}), (texts) =>
          Stream.runForEach(texts, (text) => Ref.set(latestText, text)),
        ),
      );
      yield* Hooks.on(
        KernelApi.hooks.started,
        () => Effect.asVoid(Effect.forkIn(keepLatestText, scope)),
        { stage: "extend" },
      );
      return { command: { run: () => Ref.get(latestText) }, stream: streamsText };
    }),
});

// A setup gets its settings decoded, and Paths.
export const readsSettings = Plugin.define(Caller, {
  settings: Schema.Struct({ greeting: Schema.String }),
  setup: ({ greeting }) =>
    Effect.gen(function* () {
      const paths: ReadonlyArray<string> = [
        yield* Paths.data,
        yield* Paths.user,
        yield* Paths.homedir,
      ];
      return {
        command: { run: () => Effect.succeed(`${greeting} ${paths.join(" ")}`) },
        stream: streamsText,
      };
    }),
});

// A handler fails with an ActionFailed reason; a handler with no timeout in its action's spec
// may give one per input.
export const failsWithReason = Plugin.define(Declared, {
  setup: () =>
    Effect.gen(function* () {
      const record = yield* recordsEntries;
      return {
        query: {
          run: ({ text }) =>
            text === ""
              ? Effect.fail(new ActionFailed({ reason: new Invalid({ message: "text is empty" }) }))
              : text.length > 100
                ? Effect.fail(ActionFailed.failed("at most 100 characters"))
                : Effect.succeed(text),
          timeout: ({ text }) => Duration.seconds(text.length),
        },
        record,
        stream: streamsText,
      };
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
            Effect.catchReason("ActionFailed", "Timeout", (timeout: Timeout) =>
              Effect.succeed(`timed out: ${timeout.message}`),
            ),
          ),
      },
      stream: streamsText,
    }),
});

// test/declared/query answers with a text, which a call by name gets back as JSON.
const answerText = (outcome: Outcome) =>
  outcome._tag === "Failure"
    ? `${outcome.code}: ${outcome.message}`
    : typeof outcome.output === "string"
      ? outcome.output
      : "not a text";

// A plugin that requires pico/kernel calls, follows and lists actions by name.
export const callsByName = Plugin.define(Caller, {
  requires: [KernelApi],
  setup: () =>
    Effect.gen(function* callsByName() {
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.flatMap(Kernel.catalog, (entries) => recordByName(`${entries.length} actions`)),
        { stage: "extend" },
      );
      yield* Hooks.on(Caller.hooks.text, (text) => Effect.as(recordByName(text), text), {
        stage: "extend",
      });
      return {
        command: {
          run: (_input, call) =>
            Effect.map(
              Kernel.call("test/declared/query", { text: "text" }, { under: call }),
              answerText,
            ),
        },
        stream: {
          run: (_input, call) =>
            Effect.map(
              Kernel.subscribe("test/declared/stream", {}, { under: call }),
              Stream.filter(Schema.is(Schema.String)),
            ),
        },
      };
    }),
});

// A plugin that requires pico/kernel also calls, follows and lists by name through a Kernel
// instance, however it got the instance: yield* Kernel, or Effect.serviceOption(Kernel).
export const callsByNameThroughInstance = Plugin.define(Caller, {
  requires: [KernelApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.gen(function* () {
            const kernel = yield* Effect.serviceOption(Kernel);
            if (Option.isNone(kernel)) return yield* Effect.logWarning("no Kernel to record with");
            const outcome = yield* kernel.value.call("test/declared/record", { entry: "started" });
            yield* warnOnFailure("test/declared/record")(outcome);
          }),
        { stage: "extend" },
      );
      return {
        command: {
          run: () =>
            Effect.gen(function* () {
              const kernel = yield* Effect.serviceOption(Kernel);
              if (Option.isNone(kernel)) return "no Kernel";
              const entries = yield* kernel.value.catalog;
              return `${entries.length} actions`;
            }),
        },
        stream: {
          run: (_input, call) =>
            Effect.gen(function* () {
              const kernel = yield* Kernel;
              const items = yield* kernel.subscribe("test/declared/stream", {}, { under: call });
              return Stream.filter(items, Schema.is(Schema.String));
            }),
        },
      };
    }),
});

// Calling by name adds Kernel and Uses of pico/kernel, and the call answers with an Outcome.
const byName = Kernel.call("test/declared/query", { text: "text" });
export const byNameNeeds: Types.Equals<
  Effect.Services<typeof byName>,
  Kernel | Uses<typeof KernelApi.name>
> = true;
export const followByNameNeeds: Types.Equals<
  Effect.Services<ReturnType<typeof Kernel.subscribe>>,
  Kernel | Uses<typeof KernelApi.name> | Scope.Scope
> = true;
export const catalogNeeds: Types.Equals<
  Effect.Services<typeof Kernel.catalog>,
  Kernel | Uses<typeof KernelApi.name>
> = true;
export const byNameAnswersOutcome: Types.Equals<
  Effect.Success<ReturnType<typeof Kernel.call>>,
  Outcome
> = true;

// A call by name never fails: every result, a failure too, is an Outcome value. This holds for
// Kernel.call and for the call of a Kernel instance.
export const byNameNeverFails: Types.Equals<Effect.Error<typeof byName>, never> = true;
export const instanceByNameNeverFails: Types.Equals<
  Effect.Error<ReturnType<Context.Service.Shape<typeof Kernel>["call"]>>,
  never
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
  by: PluginName.make("test/caller"),
};
export const nestedCall: Call = {
  id: CallId.make("r7/1"),
  action: ActionName.make("test/declared/query"),
  by: PluginName.make("test/caller"),
  chain: [parent],
};
export const callOptions: CallOptions = { timeout: Duration.seconds(30), under: nestedCall };
export const anyAction: AnyAction = Declared.actions.query;
export const json: Json = { text: "text", done: false };
