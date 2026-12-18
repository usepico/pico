// Runs pico/jobs on a real kernel with the real pico/transcript, pico/loop and pico/tools, a
// pico/models double whose requests the test answers, the acme/worker fixture that starts and
// finishes jobs, and a test plugin that runs the test's script.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@usepico/kernel";
import {
  ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  Kernel as KernelService,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { JobId, JobsApi } from "@usepico/jobs/api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { type ModelRef, ModelsApi, type Reply, ToolCallId, ToolName } from "@usepico/models/api";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import worker, { WorkerApi } from "./fixtures/plugin-worker/src/index.ts";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const J1 = JobId.make("01KDVDP000000000000000000A");
export const J2 = JobId.make("01KDVDP000000000000000000B");
export const J3 = JobId.make("01KDVDP000000000000000000C");
export const J4 = JobId.make("01KDVDP000000000000000000D");

export const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

const UiApi = Plugin.api("test/ui", {});

type ReplyAction = typeof ModelsApi.actions.reply;
type ReplyInput = ReplyAction["input"]["Type"];
type ReplyOutput = ReplyAction["output"]["Type"];

export interface Request {
  readonly input: ReplyInput;
  readonly answer: Deferred.Deferred<ReplyOutput, ActionFailed>;
}

// A pico/models double that takes every model: each request waits until the test answers it.
export const scriptedModels = Effect.gen(function* () {
  const requests = yield* Queue.unbounded<Request>();
  const definition = Plugin.define(ModelsApi, {
    setup: () =>
      Effect.succeed({
        check: { run: () => Effect.succeed({ contextWindow: null }) },
        reply: {
          run: (input: ReplyInput) =>
            Effect.gen(function* () {
              const answer = yield* Deferred.make<ReplyOutput, ActionFailed>();
              yield* Queue.offer(requests, { input, answer });
              return yield* Deferred.await(answer);
            }),
        },
      }),
  });
  return { definition, requests };
});

export type ScriptedModels = Effect.Success<typeof scriptedModels>;

export const replyWith = (content: Reply["content"]): ReplyOutput => ({
  _tag: "Reply",
  model: fable,
  content,
  stop: "end",
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
});

export const text = (said: string) => replyWith([{ type: "text", text: said }]);

export const calls = (name: string, input: Schema.Json, id = "call_1") =>
  replyWith([{ type: "call", id: ToolCallId.make(id), name: ToolName.make(name), input }]);

export const nextRequest = (models: ScriptedModels) => Queue.take(models.requests);

export const answer = (models: ScriptedModels, output: ReplyOutput) =>
  Effect.tap(nextRequest(models), (request) => Deferred.succeed(request.answer, output));

export const reply = (request: Request, output: ReplyOutput) =>
  Deferred.succeed(request.answer, output);

// Whether a model request is waiting that the test has not taken.
export const requestWaiting = (models: ScriptedModels) =>
  Effect.map(Queue.size(models.requests), (size) => size > 0);

export const dataDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped();
}).pipe(Effect.provide(BunFileSystem.layer));

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  | HandlerServices
  | KernelService
  | Uses<typeof KernelApi.name>
  | Uses<typeof LoopApi.name>
  | Uses<typeof TranscriptApi.name>
  | Uses<typeof JobsApi.name>
  | Scope.Scope
>;

type Definition = Kernel.Enabled["definition"];

export interface Options {
  readonly worker?: boolean;
  readonly loop?: Definition;
  readonly transcript?: Definition;
}

// Starts a kernel on dir, runs script as test/ui once every plugin is up, and stops the kernel
// when the script ends. Each plugin keeps its data under dir, so a second call restarts on it.
export const asUi = <A>(
  dir: string,
  models: ScriptedModels,
  script: Script<A>,
  options: Options = {},
) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [KernelApi, LoopApi, TranscriptApi, JobsApi],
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
    const enabled: ReadonlyArray<readonly [string, Definition]> = [
      ["transcript", options.transcript ?? transcript],
      ["models", models.definition],
      ["loop", options.loop ?? loop],
      ["tools", tools],
      ["jobs", jobs],
      ...(options.worker === false ? [] : [["worker", worker] as const]),
      ["ui", ui],
    ];
    const fs = yield* FileSystem.FileSystem;
    for (const [name] of enabled) yield* fs.makeDirectory(`${dir}/${name}`, { recursive: true });
    const plugins = enabled.map(([name, definition]) => ({
      definition,
      settings: {},
      paths: { data: `${dir}/${name}`, user: `${dir}/user`, homedir: `${dir}/home` },
    }));
    return yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
  }).pipe(Effect.provide(BunFileSystem.layer));

// pico/loop, except that notify fails for each input id in failing: before it writes the notice, as
// when the daemon stops between a job's end and its notice; after it wrote it, as when the daemon
// stops before pico/jobs marks the report delivered; or slowly, three seconds after the call. It
// records in notified the id of each notify call it gets, and in answered each answer the real
// notify gave.
export const watchedLoop = (
  failing: ReadonlyArray<string> = [],
  fails: "before" | "after" | "slow" = "before",
) => {
  const notified: Array<string> = [];
  const answered: Array<string> = [];
  const definition: typeof loop = {
    ...loop,
    setup: (settings) =>
      Effect.map(loop.setup(settings), (handlers) => ({
        ...handlers,
        notify: {
          run: (input, call) => {
            const notify = Effect.tap(handlers.notify.run(input, call), ({ _tag }) =>
              Effect.sync(() => answered.push(`${input.id} ${_tag}`)),
            );
            const stopping = ActionFailed.failed("pico/loop is stopping");
            return Effect.suspend(() => {
              notified.push(input.id);
              if (!failing.includes(input.id)) return notify;
              switch (fails) {
                case "before":
                  return stopping;
                case "after":
                  return Effect.andThen(notify, stopping);
                case "slow":
                  return Effect.andThen(Effect.sleep(Duration.seconds(3)), stopping);
              }
            });
          },
        },
      })),
  };
  return { definition, notified, answered };
};

// pico/transcript, except that each read of input entries that pico/loop/await-input makes puts its
// session in looks once it answers: await-input makes one each time it looks for an unread input.
export const watchedTranscript = Effect.gen(function* () {
  const looks = yield* Queue.unbounded<SessionId>();
  const definition: typeof transcript = {
    ...transcript,
    setup: (settings) =>
      Effect.map(transcript.setup(settings), (handlers) => ({
        ...handlers,
        read: {
          run: (read, call) =>
            Effect.tap(handlers.read.run(read, call), () =>
              read.where?.values.includes("input") === true &&
              call.chain.some(({ action }) => action === LoopApi.actions["await-input"].name)
                ? Queue.offer(looks, read.session)
                : Effect.void,
            ),
        },
      })),
  };
  return { definition, looks };
});

export type WatchedTranscript = Effect.Success<typeof watchedTranscript>;

// Waits until await-input has looked for an unread input and found none, and its timeout of
// `millis` from now runs, so that the test moves the clock past no call still in flight.
export const untilWaiting = (watched: WatchedTranscript, millis: number) =>
  Effect.andThen(Queue.take(watched.looks), untilSleeping(millis));

// Calls an action of acme/worker by name, so a test runs with acme/worker off too.
const viaWorker =
  <D extends (typeof WorkerApi.actions)[keyof typeof WorkerApi.actions]>(action: D) =>
  (input: D["input"]["Type"]) =>
    Effect.flatMap(
      KernelService.call(action.name, Schema.encodeSync(action.input)(input)),
      (outcome) =>
        outcome._tag === "Success"
          ? Effect.succeed(
              Schema.decodeUnknownSync(action.output)(outcome.output) as D["output"]["Type"],
            )
          : Effect.die(new Error(`${action.name} ${outcome.code}: ${outcome.message}`)),
    );

export const begin = viaWorker(WorkerApi.actions.begin);
export const end = viaWorker(WorkerApi.actions.end);
export const stops = viaWorker(WorkerApi.actions.stops);

export const create = (session: SessionId) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp/w", model: fable });

// Creates the session and sends it a user message, which starts a run.
export const started = (session: SessionId = S1, said = "跑一下测试") =>
  Effect.andThen(
    create(session),
    Actions.call(LoopApi.actions.send, { session, id: I1, text: said }),
  );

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

export const inputsKeyed = (key: string) => (entries: ReadonlyArray<Entry>) =>
  entries.filter((entry) => entry.kind === "input" && entry.key === key);

// Waits until some fiber sleeps until `millis` from now on the TestClock, by yielding, not sleeping.
export const untilSleeping = (millis: number) =>
  TestClock.testClockWith((clock) => {
    const deadline = clock.currentTimeMillisUnsafe() + millis;
    const check: Effect.Effect<void> = Effect.suspend(() =>
      clock.stateUnsafe().sleeps.some(([at]) => at === deadline)
        ? Effect.void
        : Effect.andThen(Effect.yieldNow, check),
    );
    return check;
  });

// Lets every other fiber take many turns, for a check that something did not happen.
export const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

export const user = (said: string) => ({ role: "user", parts: [{ type: "text", text: said }] });

export const notice = (said: string) => user(`[from pico/jobs]\n${said}`);

export const result = (said: string, failed = false, call = "call_1") => ({
  role: "result",
  call,
  failed,
  parts: [{ type: "text", text: said }],
});

export const assistantCalls = (name: string, input: Schema.Json, id = "call_1") => ({
  role: "assistant",
  model: fable,
  parts: [{ type: "call", id, name, input }],
});

// Whether some fiber sleeps until `at` on the TestClock.
export const sleepsUntil = (at: number) =>
  TestClock.testClockWith((clock) =>
    Effect.sync(() => clock.stateUnsafe().sleeps.some(([until]) => until === at)),
  );
