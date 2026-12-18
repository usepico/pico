// Runs pico/loop on a real kernel with the real pico/transcript, and pico/models either scripted
// here or the real plugin, beside a test plugin that calls the loop's actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";
import * as Kernel from "@usepico/kernel";
import {
  type ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  type Kernel as KernelService,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { Archive, InputId, LoopApi } from "@usepico/loop/api";
import { type ModelRef, ModelsApi, type Reply } from "@usepico/models/api";
import { transcript } from "@usepico/transcript";
import { type Entry, type Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const I3 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QT");

export const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };
export const gpt5: ModelRef = { provider: "openai", model: "gpt-5" };

export const UiApi = Plugin.api("test/ui", {});

type ReplyAction = typeof ModelsApi.actions.reply;
export type ReplyInput = ReplyAction["input"]["Type"];
export type ReplyOutput = ReplyAction["output"]["Type"];

export interface Request {
  readonly input: ReplyInput;
  readonly answer: Deferred.Deferred<ReplyOutput, ActionFailed>;
  readonly interrupted: Deferred.Deferred<void>;
}

// A pico/models double that takes every model: each request waits until the test answers it. A request whose cacheKey is
// in `stubborn` keeps waiting through an interrupt. `inFlight` holds the cacheKey of each request
// whose handler has not returned yet.
export const scriptedModels = Effect.gen(function* () {
  const requests = yield* Queue.unbounded<Request>();
  const seen: Array<ReplyInput> = [];
  const stubborn = new Set<string>();
  const inFlight: Array<string> = [];
  const definition = Plugin.define(ModelsApi, {
    setup: () =>
      Effect.succeed({
        check: { run: () => Effect.succeed({ contextWindow: null }) },
        reply: {
          run: (input: ReplyInput) =>
            Effect.gen(function* () {
              const answer = yield* Deferred.make<ReplyOutput, ActionFailed>();
              const interrupted = yield* Deferred.make<void>();
              const key = input.cacheKey ?? "";
              seen.push(input);
              inFlight.push(key);
              const waiting = Effect.andThen(
                Queue.offer(requests, { input, answer, interrupted }),
                Deferred.await(answer),
              );
              return yield* Effect.ensuring(
                stubborn.has(key)
                  ? Effect.uninterruptible(waiting)
                  : Effect.onInterrupt(waiting, () => Deferred.succeed(interrupted, undefined)),
                Effect.sync(() => inFlight.splice(inFlight.indexOf(key), 1)),
              );
            }),
        },
      }),
  });
  return { definition, settings: {}, requests, seen, stubborn, inFlight };
});

export type ScriptedModels = Effect.Success<typeof scriptedModels>;

export const replyWith = (content: Reply["content"], model: ModelRef = fable): Reply => ({
  _tag: "Reply",
  model,
  content,
  stop: "end",
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
});

export const text = (said: string, model: ModelRef = fable): Reply =>
  replyWith([{ type: "text", text: said }], model);

export const nextRequest = (models: ScriptedModels) => Queue.take(models.requests);

export const reply = (request: Request, output: ReplyOutput) =>
  Deferred.succeed(request.answer, output);

export const answer = (models: ScriptedModels, output: ReplyOutput) =>
  Effect.tap(nextRequest(models), (request) => reply(request, output));

// The paths the kernel hands a plugin whose data is root/name.
export const pathsIn = (root: string, name: string) => ({
  data: `${root}/${name}`,
  user: `${root}/user`,
  homedir: `${root}/home`,
});

export const dataDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dir = yield* fs.makeTempDirectoryScoped();
  yield* fs.makeDirectory(`${dir}/transcript`);
  yield* fs.makeDirectory(`${dir}/loop`);
  yield* fs.makeDirectory(`${dir}/models`);
  yield* fs.makeDirectory(`${dir}/ui`);
  yield* fs.makeDirectory(`${dir}/acme`);
  return dir;
}).pipe(Effect.provide(BunFileSystem.layer));

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  HandlerServices | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name> | Scope.Scope
>;

type Models = Pick<Kernel.Enabled, "definition" | "settings">;

// Starts a kernel on dir, runs script as test/ui once every plugin is up, and stops the kernel
// when the script ends.
export const asUi = <A>(
  dir: string,
  models: Models,
  script: Script<A>,
  more: (
    plugin: typeof UiApi,
  ) => Effect.Effect<
    void,
    never,
    Hooks | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name>
  > = () => Effect.void,
  options: { readonly acme?: Models; readonly transcript?: typeof transcript } = {},
) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* more(UiApi);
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
    const plugins = [
      {
        definition: options.transcript ?? transcript,
        settings: {},
        paths: pathsIn(dir, "transcript"),
      },
      { definition: models.definition, settings: models.settings, paths: pathsIn(dir, "models") },
      { definition: loop, settings: {}, paths: pathsIn(dir, "loop") },
      { definition: ui, settings: {}, paths: pathsIn(dir, "ui") },
      ...(options.acme === undefined ? [] : [{ ...options.acme, paths: pathsIn(dir, "acme") }]),
    ];
    return yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
  });

type AsAcme<A> = Effect.Effect<A, ActionFailed, HandlerServices | Uses<typeof LoopApi.name>>;

const AcmeApi = Plugin.api("acme/notifier", {});

// A plugin named acme/notifier: `as` runs an effect inside it, so the kernel records
// acme/notifier as the caller of each action the effect calls.
export const acmeNotifier = Effect.gen(function* () {
  const work = yield* Queue.unbounded<AsAcme<void>>();
  const definition = Plugin.define(AcmeApi, {
    requires: [LoopApi],
    setup: () =>
      Effect.gen(function* () {
        const scope = yield* Scope.Scope;
        yield* Hooks.on(
          KernelApi.hooks.started,
          () =>
            Effect.asVoid(
              Effect.forkIn(
                Effect.forever(
                  Effect.flatMap(Queue.take(work), (job) => Effect.forkIn(job, scope)),
                ),
                scope,
              ),
            ),
          { stage: "extend" },
        );
      }),
  });
  const as = <A>(effect: AsAcme<A>) =>
    Effect.gen(function* () {
      const done = yield* Deferred.make<A, ActionFailed>();
      yield* Queue.offer(
        work,
        Effect.flatMap(Effect.exit(effect), (exit) => Deferred.done(done, exit)).pipe(
          Effect.asVoid,
        ),
      );
      return yield* Deferred.await(done);
    });
  return { plugin: { definition, settings: {} }, as };
});

// pico/transcript, except that each read of input entries puts its session in inputReads once it
// answers, and a write of the input with the key hold answers only after release, once the
// transcript has committed it and put its seqs in committed.
export const watchedTranscript = (hold?: InputId) =>
  Effect.gen(function* () {
    const inputReads = yield* Queue.unbounded<SessionId>();
    const committed = yield* Deferred.make<ReadonlyArray<Seq>>();
    const release = yield* Deferred.make<void>();
    const definition: typeof transcript = {
      ...transcript,
      setup: (settings) =>
        Effect.map(transcript.setup(settings), (handlers) => ({
          ...handlers,
          read: {
            run: (read, call) =>
              Effect.tap(handlers.read.run(read, call), () =>
                read.where?.values.includes("input") === true
                  ? Queue.offer(inputReads, read.session)
                  : Effect.void,
              ),
          },
          write: {
            run: (write, call) =>
              Effect.tap(handlers.write.run(write, call), (written) =>
                hold !== undefined &&
                written._tag === "Written" &&
                write.entries.some((entry) => entry.key === hold)
                  ? Effect.andThen(
                      Deferred.succeed(committed, written.seqs),
                      Deferred.await(release),
                    )
                  : Effect.void,
              ),
          },
        })),
    };
    return { definition, inputReads, committed, release };
  });

const decodeArchive = Schema.decodeUnknownOption(Archive);

// pico/transcript, except that a write of an archive entry whose data passes held completes
// reached and answers only after release, once the transcript has committed it.
export const holdingTranscript = (
  held: (data: typeof Archive.Type) => boolean,
  reached: Deferred.Deferred<void>,
  release: Deferred.Deferred<void>,
): typeof transcript => ({
  ...transcript,
  setup: (settings) =>
    Effect.map(transcript.setup(settings), (handlers) => ({
      ...handlers,
      write: {
        run: (write, call) =>
          Effect.tap(handlers.write.run(write, call), () =>
            write.entries.some(
              ({ kind, data }) =>
                kind === "archive" &&
                Option.match(decodeArchive(data), { onNone: () => false, onSome: held }),
            )
              ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(release))
              : Effect.void,
          ),
      },
    })),
});

// Runs start, then waits until a read of input entries answers after start began, such as the
// first look of an await-input that start leads to, so that what the test writes next comes later.
export const thenInputRead = <A, E, R>(
  watched: Effect.Success<ReturnType<typeof watchedTranscript>>,
  start: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    yield* Queue.clear(watched.inputReads);
    const started = yield* start;
    yield* Queue.take(watched.inputReads);
    return started;
  });

export interface Shown {
  readonly kind: string;
  readonly key: string | null;
  readonly data: unknown;
}

export const readAll = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1000 }),
    ({ entries }) => entries,
  );

export const shown = (entries: ReadonlyArray<Entry>): ReadonlyArray<Shown> =>
  entries.map(({ kind, key, data }) => ({ kind, key, data }));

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

// Lets every other fiber take many turns, for a check that something did not happen.
export const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

export const runEnds = (count: number) => (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "run-end").length >= count;

export const user = (said: string) => ({ role: "user", parts: [{ type: "text", text: said }] });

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

export const transient = (after?: number): ReplyOutput => ({
  _tag: "Error",
  model: fable,
  error: {
    _tag: "Transient",
    message: "429 Too Many Requests",
    ...(after === undefined ? {} : { after }),
  },
});

// Writes an API key the way omp does, so the real pico/models reads it from its authFile.
export const authFile = (dir: string, provider: string, key: string) =>
  Effect.promise(async () => {
    const file = `${dir}/agent.db`;
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    await auth.credentials.set(provider, { type: "api_key", key });
    auth.close();
    return file;
  });

type ActionCall = (typeof KernelApi.hooks)["action-call"]["value"]["Type"];

// Registers a pico/kernel/action-call handler in extend.
export const onActionCall = <R extends HandlerServices | KernelService | Uses<string>>(
  handler: (value: ActionCall) => Effect.Effect<ActionCall, unknown, R>,
) => Hooks.on(KernelApi.hooks["action-call"], handler, { stage: "extend" });
