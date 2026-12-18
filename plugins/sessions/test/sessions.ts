// Runs pico/sessions on a real kernel with the real pico/transcript, pico/loop, pico/tools and
// pico/jobs, a pico/models double whose requests the test answers per session, optionally
// pico/base, pico/profiles, pico/workspaces and pico/prune, acme/work, which runs jobs for a session on request,
// and a test plugin that runs the test's script. Each plugin keeps its data under dir, so a second
// run on the same dir restarts on it.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { base } from "@usepico/base";
import { jobs } from "@usepico/jobs";
import { JobId, JobsApi } from "@usepico/jobs/api";
import * as Kernel from "@usepico/kernel";
import {
  Action,
  ActionFailed,
  type AnyAction,
  Actions,
  type HandlerServices,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { type ModelRef, ModelsApi, type Reply, ToolCallId, ToolName } from "@usepico/models/api";
import { profiles } from "@usepico/profiles";
import { prune } from "@usepico/prune";
import { sessions } from "@usepico/sessions";
import { SessionsApi } from "@usepico/sessions/api";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { workspaces } from "@usepico/workspaces";

export const R1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const R2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const W1 = JobId.make("01KDVDP000000000000000000A");

export const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

type ReplyAction = typeof ModelsApi.actions.reply;
export type ReplyInput = ReplyAction["input"]["Type"];
type ReplyOutput = ReplyAction["output"]["Type"];

export interface Request {
  readonly input: ReplyInput;
  readonly answer: Deferred.Deferred<ReplyOutput, ActionFailed>;
}

// A pico/models double that takes every model: each request waits until the test answers it, and
// the test takes the requests of each session, by the cacheKey the loop sets to the session, in turn.
export const scriptedModels = Effect.sync(() => {
  const queues = new Map<string, Queue.Queue<Request>>();
  const queueOf = (session: string) =>
    Effect.map(Queue.unbounded<Request>(), (made) => {
      const queue = queues.get(session) ?? made;
      queues.set(session, queue);
      return queue;
    });
  const seen: Array<ReplyInput> = [];
  const definition = Plugin.define(ModelsApi, {
    setup: () =>
      Effect.succeed({
        check: { run: () => Effect.succeed({ contextWindow: null }) },
        reply: {
          run: (input: ReplyInput) =>
            Effect.gen(function* () {
              const answer = yield* Deferred.make<ReplyOutput, ActionFailed>();
              seen.push(input);
              yield* Queue.offer(yield* queueOf(input.cacheKey ?? ""), { input, answer });
              return yield* Deferred.await(answer);
            }),
        },
      }),
  });
  return {
    definition,
    seen,
    next: (session: SessionId) => Effect.flatMap(queueOf(session), Queue.take),
  };
});

export type ScriptedModels = Effect.Success<typeof scriptedModels>;

const replyWith = (content: Reply["content"]): ReplyOutput => ({
  _tag: "Reply",
  model: fable,
  content,
  stop: "end",
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
});

export const text = (said: string) => replyWith([{ type: "text", text: said }]);

export const calls = (name: string, input: Schema.Json, id = "call_1") =>
  replyWith([{ type: "call", id: ToolCallId.make(id), name: ToolName.make(name), input }]);

export const reply = (request: Request, output: ReplyOutput) =>
  Deferred.succeed(request.answer, output);

export const refuse = (request: Request, message: string) =>
  Deferred.fail(request.answer, ActionFailed.failed(message));

// Answers the session's next request with output, and returns that request.
export const answer = (models: ScriptedModels, session: SessionId, output: ReplyOutput) =>
  Effect.tap(models.next(session), (request) => reply(request, output));

export const WorkApi = Plugin.api("acme/work", {
  actions: {
    begin: Action.command({
      description: "Start a job for a session.",
      input: Schema.Struct({ id: JobId, session: SessionId }),
      output: Schema.Null,
    }),
    end: Action.command({
      description: "Finish a job as done.",
      input: Schema.Struct({ id: JobId, report: Schema.String }),
      output: Schema.Null,
    }),
    stop: Action.command({
      description: "Stop a job.",
      input: Schema.Struct({ job: JobId }),
      output: Schema.Null,
    }),
  },
});

const work = Plugin.define(WorkApi, {
  requires: [JobsApi],
  setup: () =>
    Effect.succeed({
      begin: {
        run: ({ id, session }) =>
          Effect.as(
            Actions.call(JobsApi.actions.start, {
              id,
              session,
              title: "tests",
              cancel: WorkApi.actions.stop.name,
            }),
            null,
          ),
      },
      end: {
        run: ({ id, report }) =>
          Effect.as(Actions.call(JobsApi.actions.finish, { id, state: "done", report }), null),
      },
      stop: { run: () => Effect.succeed(null) },
    }),
});

export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped();
}).pipe(Effect.provide(BunFileSystem.layer));

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof TranscriptApi.name>
  | Uses<typeof JobsApi.name>
  | Uses<typeof WorkApi.name>
  | Scope.Scope
>;

type Definition = Kernel.Enabled["definition"];

export interface Options {
  readonly base?: boolean;
  readonly profiles?: Parameters<typeof profiles.setup>[0];
  readonly workspaces?: boolean;
  readonly prune?: boolean;
  readonly sessions?: boolean;
  readonly loop?: Definition;
  readonly jobs?: Definition;
  readonly more?: ReadonlyArray<Definition>;
}

const UiApi = Plugin.api("test/ui", {});

// Starts a kernel on dir, runs script as test/ui once every plugin is up, and stops the kernel
// when the script ends.
export const asUi = <A>(
  dir: string,
  models: ScriptedModels,
  script: Script<A>,
  options: Options = {},
) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi, JobsApi, WorkApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* Hooks.on(
            KernelApi.hooks.started,
            () =>
              Effect.asVoid(
                Effect.forkIn(
                  Effect.flatMap(Effect.exit(Effect.scoped(script)), (exit) =>
                    Deferred.done(done, exit),
                  ),
                  scope,
                ),
              ),
            { stage: "extend" },
          );
        }),
    });
    const enabled: ReadonlyArray<readonly [string, Definition, unknown]> = [
      ["transcript", transcript, {}],
      ["models", models.definition, {}],
      ["loop", options.loop ?? loop, {}],
      ["tools", tools, {}],
      ["jobs", options.jobs ?? jobs, {}],
      ...(options.sessions === false ? [] : [["sessions", sessions, {}] as const]),
      ...(options.base === true ? [["base", base, { os: false }] as const] : []),
      ...(options.profiles === undefined
        ? []
        : [["profiles", profiles, options.profiles] as const]),
      ...(options.workspaces === true ? [["workspaces", workspaces, {}] as const] : []),
      ...(options.prune === true ? [["prune", prune, {}] as const] : []),
      ["work", work, {}],
      ...(options.more ?? []).map((definition, at) => [`more-${at}`, definition, {}] as const),
      ["ui", ui, {}],
    ];
    const fs = yield* FileSystem.FileSystem;
    for (const [name] of enabled) yield* fs.makeDirectory(`${dir}/${name}`, { recursive: true });
    const plugins = enabled.map(([name, definition, settings]) => ({
      definition,
      settings,
      paths: { data: `${dir}/${name}`, user: `${dir}/user`, homedir: `${dir}/home` },
    }));
    return yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
  }).pipe(Effect.provide(BunFileSystem.layer));

export const readAll = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1000 }),
    ({ entries }) => entries,
  );

// Waits, without polling, until the session's entries satisfy done.
export const until = (session: SessionId, done: (entries: ReadonlyArray<Entry>) => boolean) =>
  Effect.scoped(
    Effect.gen(function* () {
      const committed = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
      if (done(yield* readAll(session))) return yield* readAll(session);
      yield* Stream.runHead(
        Stream.filterEffect(committed, (entry) =>
          entry.session === session ? Effect.map(readAll(session), done) : Effect.succeed(false),
        ),
      );
      return yield* readAll(session);
    }),
  );

export const runEnds = (count: number) => (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "run-end").length >= count;

export const opus: ModelRef = { provider: "anthropic", model: "claude-opus-9", effort: "high" };

export const create = (session: SessionId, cwd: string) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd, model: opus });

// Creates the session in cwd, with opus as its model, and sends it a user message, which starts a run.
export const started = (session: SessionId, cwd: string, said = "开始") =>
  Effect.andThen(
    create(session, cwd),
    Actions.call(LoopApi.actions.send, { session, id: I1, text: said }),
  );

export const toolResults = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "tool-result").map(({ data }) => data);

const SpawnedOutput = Schema.Struct({ output: Schema.Struct({ session: SessionId }) });

// Answers the parent's next request with a call of tool, then waits for the call's result, and
// returns the request and the result.
export const callVia = (
  models: ScriptedModels,
  parent: SessionId,
  tool: string,
  input: Schema.Json,
) =>
  Effect.gen(function* () {
    const before = toolResults(yield* readAll(parent)).length;
    const request = yield* answer(models, parent, calls(tool, input, `call_${before + 1}`));
    const entries = yield* until(parent, (all) => toolResults(all).length > before);
    return { request, result: toolResults(entries).at(-1) };
  });

// Answers the parent's next request with a session_spawn call and returns the child's id too.
export const spawnVia = (models: ScriptedModels, parent: SessionId, input: Schema.Json) =>
  Effect.map(callVia(models, parent, "session_spawn", input), ({ request, result }) => {
    const child = Schema.decodeUnknownOption(SpawnedOutput)(result);
    return {
      request,
      result,
      child: child._tag === "Some" ? child.value.output.session : undefined,
    };
  });

// The inputs a session got from plugin, as their key and text.
export const inputsFrom = (entries: ReadonlyArray<Entry>, plugin: string) =>
  entries.flatMap(({ kind, key, data }) => {
    const input = Schema.decodeUnknownOption(
      Schema.Struct({ from: Schema.String, text: Schema.String }),
    )(data);
    return kind === "input" && input._tag === "Some" && input.value.from === plugin
      ? [{ key, text: input.value.text }]
      : [];
  });

export const jobsOf = (session: SessionId) => Actions.call(JobsApi.actions.list, { session });

export const runningJob = (parent: SessionId, child: SessionId) =>
  Effect.gen(function* () {
    const running = (yield* jobsOf(parent)).jobs.filter(
      ({ title, state }) => title === child && state === "running",
    );
    const [job] = running;
    if (job === undefined || running.length > 1)
      return yield* Effect.die(`${child} has ${running.length} running jobs`);
    return job.id;
  });

// Calls an action of a plugin the test may turn off, so test/ui does not require it.
export const found = <D extends AnyAction & { readonly stream: false }>(
  action: D,
  input: D["input"]["Type"],
) =>
  Effect.flatMap(Actions.find(action), (call) =>
    call._tag === "Some" ? call.value(input) : Effect.die(`${action.plugin} is off`),
  );

export const spawnDirectly = (input: typeof SessionsApi.actions.spawn.input.Type) =>
  found(SessionsApi.actions.spawn, input);

export const userText = (request: Request) =>
  request.input.messages
    .filter(({ role }) => role === "user")
    .map(({ parts }) => parts.map((part) => (part.type === "text" ? part.text : "")).join(""));

export const toolNames = (request: Request) => (request.input.tools ?? []).map(({ name }) => name);

// pico/loop, except that send fails, before it writes anything, for each message from plugin, as
// when the daemon stops between a plugin's step before a message and the message.
export const failingSend = (plugin: string): typeof loop => ({
  ...loop,
  setup: (settings) =>
    Effect.map(loop.setup(settings), (handlers) => ({
      ...handlers,
      send: {
        run: (input, call) =>
          call.by === plugin
            ? ActionFailed.failed("pico/loop is stopping")
            : handlers.send.run(input, call),
      },
    })),
});

// pico/loop, except that send fails right after it writes each message from plugin, as when the
// daemon stops between the message and a plugin's next step.
export const stopAfterSend = (plugin: string): typeof loop => ({
  ...loop,
  setup: (settings) =>
    Effect.map(loop.setup(settings), (handlers) => ({
      ...handlers,
      send: {
        run: (input, call) =>
          call.by === plugin
            ? Effect.andThen(
                handlers.send.run(input, call),
                ActionFailed.failed("pico/loop is stopping"),
              )
            : handlers.send.run(input, call),
      },
    })),
});

// pico/jobs, except that finish fails right after it ends each job of plugin, as when the daemon
// stops between finish and the plugin's next step.
export const stopAfterFinish = (plugin: string): typeof jobs => ({
  ...jobs,
  setup: (settings) =>
    Effect.map(jobs.setup(settings), (handlers) => ({
      ...handlers,
      finish: {
        run: (input, call) =>
          call.by === plugin
            ? Effect.andThen(
                handlers.finish.run(input, call),
                ActionFailed.failed("pico/jobs is stopping"),
              )
            : handlers.finish.run(input, call),
      },
    })),
});

export interface Gate {
  readonly reached: Deferred.Deferred<void>;
  readonly release: Deferred.Deferred<void>;
}

export const makeGate: Effect.Effect<Gate> = Effect.all({
  reached: Deferred.make<void>(),
  release: Deferred.make<void>(),
});

const through =
  (gate: Gate | undefined, plugin: string) =>
  <A, E, R>(by: string, effect: Effect.Effect<A, E, R>) =>
    gate === undefined || by !== plugin
      ? effect
      : Effect.andThen(
          Effect.andThen(Deferred.succeed(gate.reached, undefined), Deferred.await(gate.release)),
          effect,
        );

// pico/loop, except that each interrupt, archive and delete from plugin, and each message from
// plugin whose text passes when, completes its gate's reached and waits until the test completes
// release before it runs.
export const gatedLoop = (
  plugin: string,
  gates: {
    readonly send?: Gate;
    readonly interrupt?: Gate;
    readonly archive?: Gate;
    readonly delete?: Gate;
    readonly when?: (text: string) => boolean;
  },
): typeof loop => {
  return {
    ...loop,
    setup: (settings) =>
      Effect.map(loop.setup(settings), (handlers) => ({
        ...handlers,
        send: {
          run: (input, call) =>
            through(
              gates.when === undefined || gates.when(input.text) ? gates.send : undefined,
              plugin,
            )(call.by, handlers.send.run(input, call)),
        },
        interrupt: {
          run: (input, call) =>
            through(gates.interrupt, plugin)(call.by, handlers.interrupt.run(input, call)),
        },
        archive: {
          run: (input, call) =>
            through(gates.archive, plugin)(call.by, handlers.archive.run(input, call)),
        },
        delete: {
          run: (input, call) =>
            through(gates.delete, plugin)(call.by, handlers.delete.run(input, call)),
        },
      })),
  };
};

// pico/jobs, except that each finish from plugin completes the gate's reached and waits until the
// test completes release before it runs.
export const gatedJobs = (plugin: string, gate: Gate): typeof jobs => ({
  ...jobs,
  setup: (settings) =>
    Effect.map(jobs.setup(settings), (handlers) => ({
      ...handlers,
      finish: {
        run: (input, call) => through(gate, plugin)(call.by, handlers.finish.run(input, call)),
      },
    })),
});

export const sendDirectly = (input: typeof SessionsApi.actions.send.input.Type) =>
  found(SessionsApi.actions.send, input);

export const cancelJob = (session: SessionId, job: JobId) =>
  Actions.call(JobsApi.actions.cancel, { job, session });

// Lets every other fiber take many turns, for a check that something did not happen.
export const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

// acme/spawned records the value of each run of pico/sessions' spawned hook, with the number of
// inputs the child's transcript held then.
export const spawnedRecorder = () => {
  const spawned: Array<typeof SessionsApi.hooks.spawned.value.Type & { readonly inputs: number }> =
    [];
  const definition = Plugin.define(Plugin.api("acme/spawned", {}), {
    requires: [TranscriptApi],
    setup: () =>
      Hooks.on(
        SessionsApi.hooks.spawned,
        (value) =>
          Effect.map(readAll(value.child), (entries) => {
            spawned.push({
              ...value,
              inputs: entries.filter(({ kind }) => kind === "input").length,
            });
            return value;
          }),
        { stage: "extend" },
      ),
  });
  return { definition, spawned };
};

// Runs effect again, letting other fibers run in between, until its result satisfies done.
export const eventually = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  done: (a: A) => boolean,
): Effect.Effect<A, E, R> =>
  Effect.flatMap(effect, (a) =>
    done(a) ? Effect.succeed(a) : Effect.andThen(Effect.yieldNow, eventually(effect, done)),
  );

// acme/archived records the value of each run of pico/loop's archived hook.
export const archivedRecorder = () => {
  const archived: Array<typeof LoopApi.hooks.archived.value.Type> = [];
  const definition = Plugin.define(Plugin.api("acme/archived", {}), {
    setup: () =>
      Hooks.on(
        LoopApi.hooks.archived,
        (value) =>
          Effect.sync(() => {
            archived.push(value);
            return value;
          }),
        { stage: "extend" },
      ),
  });
  return { definition, archived };
};

export const archive = (session: SessionId, archived = true) =>
  Actions.call(LoopApi.actions.archive, { session, archived });

export const kindsOf = (entries: ReadonlyArray<Entry>) => entries.map(({ kind }) => kind);
