import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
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
  Hooks,
  Invalid,
  type Json,
  Kernel,
  KernelApi,
  Outcome,
  Plugin,
  PluginData,
  PluginId,
  type SetupServices,
  type Timeout,
  type Uses,
} from "@pico/kernel-api";

const Todo = Schema.Struct({ id: Schema.Int, text: Schema.String });
type Todo = typeof Todo.Type;

const TodoApi = Plugin.api("acme/todo", {
  actions: {
    add: Action.command({
      description: "Add a todo.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ id: Schema.Int }),
    }),
    list: Action.query({ description: "List todos.", output: Schema.Array(Todo) }),
    changes: Action.query({ description: "Follow todo changes.", output: Todo, stream: true }),
    export: Action.command({
      description: "Export every todo to a file.",
      timeout: Duration.minutes(5),
      output: Schema.Struct({ path: Schema.String }),
    }),
  },
  hooks: { added: Hook.define(Todo) },
});

export const todoNames: Types.Equals<
  [typeof TodoApi.actions.add.name, typeof TodoApi.hooks.added.name],
  ["acme/todo/add" & ActionName, "acme/todo/added"]
> = true;
export const kernelHookNames: Types.Equals<
  [typeof KernelApi.hooks.started.name, (typeof KernelApi.hooks)["action-call"]["name"]],
  ["pico/kernel/started", "pico/kernel/action-call"]
> = true;

export const startedTakesNothing: Types.Equals<typeof KernelApi.hooks.started.schema.Type, void> =
  true;

const warmCache: Effect.Effect<void, never, PluginData> = Effect.asVoid(PluginData.dir);

const listOwn = Actions.call(TodoApi.actions.list, {});

export const todo = Plugin.define(TodoApi, {
  settings: Schema.Struct({ max: Schema.Int, exports: Schema.Boolean }),
  setup: ({ max, exports }) =>
    Effect.gen(function* setupTodo() {
      const scope = yield* Scope.Scope;
      yield* Hooks.on(KernelApi.hooks.started, () => warmCache);
      yield* Hooks.on(KernelApi.hooks.started, () =>
        Effect.asVoid(Effect.forkIn(Effect.forever(listOwn), scope)),
      );
      yield* Hooks.on(TodoApi.hooks.added, (added) => Effect.as(listOwn, added));
      yield* Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(listOwn, value));
      const dir = yield* PluginData.dir;
      return {
        add: {
          run: ({ text }) =>
            Effect.gen(function* () {
              if (text.length === 0)
                return yield* new ActionFailed({
                  reason: new Invalid({ message: "text is empty" }),
                });
              if (text.length > max) return yield* ActionFailed.failed(`at most ${max} characters`);
              const added = yield* Hooks.run(TodoApi.hooks.added, { id: 1, text });
              return { id: added.id };
            }),
          render: ({ id }) => `added #${id}`,
          timeout: ({ text }) => Duration.seconds(text.length),
        },
        list: { run: () => Effect.succeed([]) },
        changes: { run: () => Stream.empty },
        export: {
          run: () =>
            exports
              ? Effect.as(Effect.ignore(listOwn), { path: `${dir}/todos.json` })
              : Effect.fail(
                  new ActionFailed({ reason: new Denied({ message: "exports are off" }) }),
                ),
        },
      };
    }),
});

const JobApi = Plugin.api("acme/job", {
  actions: {
    wait: Action.query({
      description: "Wait until the running jobs end, or until `seconds` pass.",
      input: Schema.Struct({ seconds: Schema.Int }),
      output: Schema.Array(Schema.String),
    }),
  },
});

const ReportApi = Plugin.api("acme/report", {
  actions: {
    run: Action.command({
      description: "Report the todos.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ count: Schema.Int }),
    }),
    follow: Action.query({
      description: "Each todo as it changes, as a line.",
      stream: true,
      output: Schema.Struct({ line: Schema.String }),
    }),
  },
});

const auditOrder: HandlerOptions = { after: "*", timeout: Duration.seconds(2) };

export const report = Plugin.define(ReportApi, {
  requires: [TodoApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(TodoApi.hooks.added, (added) => Effect.succeed(added));
      yield* Hooks.on(TodoApi.hooks.added, (added) =>
        Effect.as(Actions.call(TodoApi.actions.list, {}), added),
      );
      yield* Hooks.on(
        KernelApi.hooks["action-call"],
        ({ call, decision }) =>
          Effect.succeed({
            call,
            decision: call.chain.length > 3 ? Decision.block("too deep") : decision,
          }),
        auditOrder,
      );
      yield* Hooks.on(KernelApi.hooks["action-call"], ({ call, decision }) =>
        Effect.gen(function* () {
          if (call.by === "acme/report" || decision._tag === "Block") return { call, decision };
          const todos = yield* Actions.call(TodoApi.actions.list, {});
          return {
            call,
            decision: todos.length > 100 ? Decision.block("too many todos") : decision,
          };
        }),
      );
      yield* Hooks.on(KernelApi.hooks.started, () =>
        Effect.ignore(Actions.call(TodoApi.actions.add, { text: "report ready" })),
      );
      return {
        run: {
          run: ({ text }, call) =>
            Effect.gen(function* () {
              const actions = yield* Actions;
              const todos = yield* actions.call(TodoApi.actions.list, {});
              const wait = yield* Actions.find(JobApi.actions.wait);
              if (Option.isSome(wait))
                yield* Effect.ignore(wait.value({ seconds: 1 }, { under: call }));
              yield* Effect.forkDetach(
                Actions.call(TodoApi.actions.add, { text }, { under: call }).pipe(
                  Effect.catchReason("ActionFailed", "Invalid", (invalid: Invalid) =>
                    Effect.logWarning(`not added: ${invalid.message}`),
                  ),
                ),
              );
              yield* Actions.call(TodoApi.actions.export, {}, { under: call }).pipe(
                Effect.catchReason("ActionFailed", "Denied", (denied: Denied) =>
                  Effect.logInfo(`not exported: ${denied.message}`),
                ),
              );
              return { count: todos.length };
            }),
        },
        follow: {
          run: () =>
            Actions.subscribe(TodoApi.actions.changes, {}).pipe(
              Stream.map(({ id, text }) => ({ line: `#${id} ${text}` })),
            ),
        },
      };
    }),
});

const CountApi = Plugin.api("acme/count", {
  actions: {
    count: Action.query({
      description: "Count the todos.",
      output: Schema.Struct({ count: Schema.Int }),
    }),
  },
});
const countTodos = Effect.map(Actions.call(TodoApi.actions.list, {}), (todos) => ({
  count: todos.length,
}));
export const count = Plugin.define(CountApi, {
  requires: [TodoApi],
  setup: () => Effect.succeed({ count: { run: () => countTodos } }),
});

const listener = Hooks.on(TodoApi.hooks.added, (added) => Effect.succeed(added));
const listCalls = Actions.call(TodoApi.actions.list, {});
const callingListener = Hooks.on(TodoApi.hooks.added, (added) => Effect.as(listCalls, added));
const decider = Hooks.on(KernelApi.hooks["action-call"], Effect.succeed);
const callingDecider = Hooks.on(KernelApi.hooks["action-call"], (value) =>
  Effect.as(listCalls, value),
);
const warmTodos = Hooks.on(KernelApi.hooks.started, () => Effect.ignore(listCalls));
const warmFromCatalog = Hooks.on(KernelApi.hooks.started, () =>
  Effect.gen(function* () {
    const kernel = yield* Kernel;
    yield* Effect.asVoid(kernel.catalog);
  }),
);
export const listenerNeeds: Types.Equals<Effect.Services<typeof listener>, Hooks> = true;
export const callingListenerNeeds: Types.Equals<
  Effect.Services<typeof callingListener>,
  Hooks | Uses<typeof TodoApi.id>
> = true;
export const deciderNeeds: Types.Equals<Effect.Services<typeof decider>, Hooks> = true;
export const callingDeciderNeeds: Types.Equals<
  Effect.Services<typeof callingDecider>,
  Hooks | Uses<typeof TodoApi.id>
> = true;
export const warmCacheNeeds: Types.Equals<
  Effect.Services<ReturnType<typeof Hooks.on<void, PluginData>>>,
  Hooks
> = true;
export const warmTodosNeeds: Types.Equals<
  Effect.Services<typeof warmTodos>,
  Hooks | Uses<typeof TodoApi.id>
> = true;
export const kernelListenerNeeds: Types.Equals<
  Effect.Services<typeof warmFromCatalog>,
  Hooks | Uses<typeof KernelApi.id>
> = true;

const ModelApi = Plugin.api("acme/model", {
  actions: {
    turn: Action.command({
      description: "Run the model's action calls.",
      input: Schema.Struct({ calls: Schema.Array(Schema.Struct({ name: Schema.String })) }),
      output: Schema.Struct({ ended: Schema.Int }),
    }),
  },
});

const record = (call: CallId, outcome: Outcome): Effect.Effect<void, ActionFailed> =>
  outcome._tag === "Failure" && outcome.code === "invalid"
    ? Effect.fail(ActionFailed.failed(`${call}: ${outcome.message}`))
    : Effect.void;

export const model = Plugin.define(ModelApi, {
  requires: [KernelApi],
  setup: () =>
    Effect.gen(function* setupModel() {
      yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(Kernel.catalog));
      yield* Hooks.on(KernelApi.hooks.started, () =>
        Effect.flatMap(Effect.serviceOption(Kernel), (kernel) =>
          Option.isSome(kernel) ? Effect.asVoid(kernel.value.catalog) : Effect.void,
        ),
      );
      yield* Hooks.on(TodoApi.hooks.added, (added) =>
        Effect.as(Kernel.call("acme/audit/record", { tag: "added" }), added),
      );
      yield* Hooks.on(KernelApi.hooks["action-call"], (value) =>
        Effect.gen(function* () {
          const kernel = yield* Kernel;
          yield* Stream.runDrain(kernel.subscribe("acme/audit/lines", {}).pipe(Stream.take(1)));
          return value;
        }),
      );
      return {
        turn: {
          run: ({ calls }, call) =>
            Effect.gen(function* () {
              const kernel = yield* Kernel;
              const usesKernel = yield* Effect.context<Uses<typeof KernelApi.id>>();
              const catalog = yield* Kernel.catalog;
              const offered = catalog.filter((entry) => !entry.stream && entry.kind === "query");
              const outcomes = yield* Effect.forEach(calls, ({ name }, at) => {
                const id = CallId.make(`${call.id}/${at}`);
                return kernel.call(
                  name,
                  {},
                  {
                    id,
                    under: call,
                    timeout: Duration.minutes(10),
                    settled: (outcome) =>
                      Effect.andThen(
                        record(id, outcome),
                        kernel
                          .call("acme/audit/record", { tag: outcome._tag })
                          .pipe(Effect.asVoid, Effect.provideContext(usesKernel)),
                      ),
                  },
                );
              });
              yield* Stream.runDrain(
                Kernel.subscribe("acme/report/follow", {}, { under: call }).pipe(
                  Stream.take(offered.length),
                ),
              );
              return { ended: outcomes.length };
            }),
        },
      };
    }),
});

const byName = Kernel.call("acme/todo/list", {});
export const byNameUses: Types.Equals<
  Effect.Services<typeof byName>,
  Kernel | Uses<typeof KernelApi.id>
> = true;
export const subscribeByNameUses: Types.Equals<
  Stream.Services<ReturnType<typeof Kernel.subscribe>>,
  Kernel | Uses<typeof KernelApi.id>
> = true;
export const catalogUses: Types.Equals<
  Effect.Services<typeof Kernel.catalog>,
  Kernel | Uses<typeof KernelApi.id>
> = true;
export const byNameFailsOnlyInSettled: Types.Equals<Effect.Error<typeof byName>, never> = true;
export const byNameOutcome: Types.Equals<
  Effect.Success<ReturnType<typeof Kernel.call>>,
  Outcome
> = true;
export const settledError: Types.Equals<
  Effect.Error<ReturnType<typeof Kernel.call<Timeout>>>,
  Timeout
> = true;
export const catalogEntries: Types.Equals<
  Effect.Success<typeof Kernel.catalog>,
  ReadonlyArray<CatalogEntry>
> = true;
export const callUses: Types.Equals<
  Effect.Services<ReturnType<typeof Actions.call<typeof TodoApi.actions.list>>>,
  Actions | Uses<typeof TodoApi.id>
> = true;
export const findUsesNothing: Types.Equals<
  Effect.Services<ReturnType<typeof Actions.find<typeof JobApi.actions.wait>>>,
  Actions
> = true;
export const handlerServices: Types.Equals<HandlerServices, PluginData | Hooks | Actions> = true;
export const setupServices: Types.Equals<SetupServices, PluginData | Hooks> = true;

const root: Frame = {
  id: CallId.make("r7"),
  action: ActionName.make("acme/repl/run"),
  by: PluginId.make("acme/model"),
};
export const nested: Call = {
  id: CallId.make("r7/1"),
  action: ActionName.make("acme/shell/bash"),
  by: PluginId.make("acme/repl"),
  chain: [root],
};
export const callOptions: CallOptions = { timeout: Duration.seconds(30), under: nested };
export const anyAction: AnyAction = TodoApi.actions.list;
export const addedHook: HookDef<Todo> = TodoApi.hooks.added;
export const json: Json = { text: "buy milk", done: false };
