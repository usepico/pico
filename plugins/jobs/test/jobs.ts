// Runs pico/jobs on a real kernel with the real pico/transcript, pico/loop and pico/tools, a
// pico/models double whose requests the test answers, the acme/worker fixture that starts and
// finishes jobs, and a test plugin that runs the test's script.
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { ActionFailed, Actions, Kernel as KernelService } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { JobId } from "@usepico/jobs/api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { type Reply, ToolCallId, ToolName } from "@usepico/models/api";
import { fable, replyWith, type ScriptedModels, user } from "@usepico/models/testing";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId } from "@usepico/transcript/api";
import worker, { WorkerApi } from "./fixtures/plugin-worker/src/index.ts";

export { tempDir } from "@usepico/kernel/testing";
export { readAll, runEnds, until } from "@usepico/loop/testing";
export {
  answer,
  fable,
  nextRequest,
  reply,
  replyWith,
  scriptedModels,
  type ScriptedModels,
  text,
  user,
} from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const J1 = JobId.make("01KDVDP000000000000000000A");
export const J2 = JobId.make("01KDVDP000000000000000000B");
export const J3 = JobId.make("01KDVDP000000000000000000C");
export const J4 = JobId.make("01KDVDP000000000000000000D");

export const calls = (name: string, input: Schema.Json, id = "call_1") =>
  replyWith([{ type: "call", id: ToolCallId.make(id), name: ToolName.make(name), input }]);

// Whether a model request is waiting that the test has not taken.
export const requestWaiting = (models: ScriptedModels) =>
  Effect.map(Queue.size(models.requests), (size) => size > 0);

type Definition = Kernel.Enabled["definition"];

export interface Options {
  readonly dir?: string;
  readonly worker?: boolean;
  readonly loop?: Definition;
  readonly transcript?: Definition;
}

// Starts a kernel on dir, or a temp directory, runs script once every plugin is up, and stops the
// kernel when the script ends. Each plugin keeps its data under dir, so a second call restarts on it.
export const asUi = <A>(models: ScriptedModels, script: Script<A>, options: Options = {}) =>
  withKernel(
    [
      ["transcript", options.transcript ?? transcript],
      ["models", models.definition],
      ["loop", options.loop ?? loop],
      ["tools", tools],
      ["jobs", jobs],
      ...(options.worker === false ? [] : [["worker", worker] as const]),
    ],
    script,
    options.dir === undefined ? {} : { dir: options.dir },
  );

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
