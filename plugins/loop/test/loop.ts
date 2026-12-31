// Runs pico/loop on a real kernel with the real pico/transcript, and pico/models either scripted
// here or the real plugin, beside a test plugin that calls the loop's actions.
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel } from "@usepico/kernel/testing";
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
import type { ModelRef } from "@usepico/models/api";
import { fable, type ReplyOutput, scriptedModels } from "@usepico/models/testing";
import { transcript } from "@usepico/transcript";
import { type Entry, type Seq, SessionId, type TranscriptApi } from "@usepico/transcript/api";

export { tempDir, untilSleeping } from "@usepico/kernel/testing";
export { readAll, runEnds, until } from "@usepico/loop/testing";
export {
  answer,
  calls,
  fable,
  nextRequest,
  type ReplyInput,
  type ReplyOutput,
  reply,
  replyWith,
  scriptedModels,
  text,
  user,
} from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const I3 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QT");

export const gpt5: ModelRef = { provider: "openai", model: "gpt-5" };

// Creates S1 and sends it I1, which starts a run.
export const started = Effect.gen(function* () {
  yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: fable });
  yield* Actions.call(LoopApi.actions.send, { session: S1, id: I1, text: "打印机打印不了" });
});

// scriptedModels, except that a request whose cacheKey is in stubborn keeps waiting through an
// interrupt, and each other request an interrupt ends puts its cacheKey in interrupted.
export const watchedModels = Effect.gen(function* () {
  const models = yield* scriptedModels;
  const stubborn = new Set<string>();
  const interrupted = yield* Queue.unbounded<string | undefined>();
  const definition: typeof models.definition = {
    ...models.definition,
    setup: () =>
      Effect.map(models.definition.setup(), (handlers) => ({
        ...handlers,
        reply: {
          run: (input, call) =>
            stubborn.has(input.cacheKey ?? "")
              ? Effect.uninterruptible(handlers.reply.run(input, call))
              : Effect.onInterrupt(handlers.reply.run(input, call), () =>
                  Queue.offer(interrupted, input.cacheKey),
                ),
        },
      })),
  };
  return { ...models, definition, stubborn, interrupted };
});

type Models = Pick<Kernel.Enabled, "definition">;

export interface Options {
  readonly dir?: string;
  readonly more?: () => Effect.Effect<
    void,
    never,
    Hooks | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name>
  >;
  readonly acme?: Models;
  readonly transcript?: typeof transcript;
}

// Runs script on a kernel with pico/transcript, models and pico/loop, in dir or a temp directory,
// once every plugin is up.
export const asUi = <A>(models: Models, script: Script<A>, options: Options = {}) =>
  withKernel(
    [
      ["transcript", options.transcript ?? transcript],
      ["models", models.definition],
      ["loop", loop],
      ...(options.acme === undefined ? [] : [["acme", options.acme.definition] as const]),
    ],
    script,
    {
      ...(options.dir === undefined ? {} : { dir: options.dir }),
      ...(options.more === undefined ? {} : { handlers: options.more() }),
    },
  );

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
  return { plugin: { definition }, as };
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
      setup: () =>
        Effect.map(transcript.setup(), (handlers) => ({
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
  setup: () =>
    Effect.map(transcript.setup(), (handlers) => ({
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

export const shown = (entries: ReadonlyArray<Entry>): ReadonlyArray<Shown> =>
  entries.map(({ kind, key, data }) => ({ kind, key, data }));

// Lets every other fiber take many turns, for a check that something did not happen.
export const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

export const transient = (after?: number): ReplyOutput => ({
  _tag: "Error",
  model: fable,
  error: {
    _tag: "Transient",
    message: "429 Too Many Requests",
    ...(after === undefined ? {} : { after }),
  },
});

type ActionCall = (typeof KernelApi.hooks)["action-call"]["value"]["Type"];

// Registers a pico/kernel/action-call handler in extend.
export const onActionCall = <R extends HandlerServices | KernelService | Uses<string>>(
  handler: (value: ActionCall) => Effect.Effect<ActionCall, unknown, R>,
) => Hooks.on(KernelApi.hooks["action-call"], handler, { stage: "extend" });

type Row = (typeof LoopApi.actions.states.output.Type)[number];

// The lists of a subscription to states: row waits until the newest list holds a row of session that
// matches wanted, and gone until it holds none.
export const watching = Effect.gen(function* () {
  let latest: ReadonlyArray<Row> = [];
  let count = 0;
  const lists = yield* Queue.unbounded<ReadonlyArray<Row>>();
  yield* (yield* Actions.subscribe(LoopApi.actions.states, {})).pipe(
    Stream.runForEach((list) => {
      latest = list;
      count += 1;
      return Queue.offer(lists, list);
    }),
    Effect.forkScoped,
  );
  const matches = (session: Row["session"], wanted: Partial<Row>) =>
    latest.find(
      (each) =>
        each.session === session &&
        Object.entries(wanted).every(
          ([key, value]) => JSON.stringify(each[key as keyof Row]) === JSON.stringify(value),
        ),
    );
  const row = (session: Row["session"], wanted: Partial<Row>) =>
    Effect.gen(function* () {
      while (matches(session, wanted) === undefined) yield* Queue.take(lists);
      return yield* Effect.fromNullishOr(matches(session, wanted));
    }).pipe(Effect.orDie);
  const current = (session: Row["session"]) => latest.find((each) => each.session === session);
  const gone = (session: Row["session"]) =>
    Effect.gen(function* () {
      while (latest.some((each) => each.session === session)) yield* Queue.take(lists);
    });
  return { row, gone, current, count: () => count };
});
