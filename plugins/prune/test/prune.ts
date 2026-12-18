// Runs pico/prune on a real kernel with the real pico/transcript and pico/loop, beside a pico/models
// double whose requests wait until the test answers them, and a test plugin that calls the loop's
// actions and answers tool calls.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Kernel from "@usepico/kernel";
import {
  type ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import {
  type ModelRef,
  ModelsApi,
  type Reply,
  type ReplyPart,
  ToolCallId,
  ToolName,
} from "@usepico/models/api";
import { prune } from "@usepico/prune";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

const ids = [
  "01KDVDNAZ9GMVY4WD7SY5WWXHK",
  "01KDVDNAZFKHP1DQ6EJXHTHPZS",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QT",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QV",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QW",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QX",
].map((id) => InputId.make(id));

// The id of the session's nth input, from 1.
export const input = (nth: number): InputId => {
  const id = ids[nth - 1];
  if (id === undefined) throw new Error(`no input id ${nth}`);
  return id;
};

export const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

const UiApi = Plugin.api("test/ui", {});

type ReplyAction = typeof ModelsApi.actions.reply;
export type ReplyInput = ReplyAction["input"]["Type"];
type ReplyOutput = ReplyAction["output"]["Type"];

interface Request {
  readonly input: ReplyInput;
  readonly answer: Deferred.Deferred<ReplyOutput, ActionFailed>;
}

// A pico/models double that takes every model: each request waits until the test answers it.
const scriptedModels = Effect.gen(function* () {
  const requests = yield* Queue.unbounded<Request>();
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
              yield* Queue.offer(requests, { input, answer });
              return yield* Deferred.await(answer);
            }),
        },
      }),
  });
  return { definition, requests, seen };
});

type Models = Effect.Success<typeof scriptedModels>;

export const call = (id: string) =>
  ({
    type: "call",
    id: ToolCallId.make(id),
    name: ToolName.make("lpstat"),
    input: {},
  }) as const;

export const replyWith = (content: ReadonlyArray<ReplyPart>, native?: Reply["native"]): Reply => ({
  _tag: "Reply",
  model: fable,
  content,
  stop: "end",
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
  ...(native === undefined ? {} : { native }),
});

export const text = (said: string) => replyWith([{ type: "text", text: said }]);

export const user = (said: string) => ({ role: "user", parts: [{ type: "text", text: said }] });

export const assistant = (parts: ReadonlyArray<ReplyPart>) => ({
  role: "assistant",
  model: fable,
  parts,
});

export const said = (words: string) => assistant([{ type: "text", text: words }]);

export const result = (id: string, failed: boolean, words: string) => ({
  role: "result",
  call: id,
  failed,
  parts: [{ type: "text", text: words }],
});

export const readAll = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1000 }),
    ({ entries }) => entries,
  );

const runEnds = (count: number) => (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "run-end").length >= count;

// Waits, without polling, until the session has count run-end entries.
export const untilRunEnds = (session: SessionId, count: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      const committed = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
      if (runEnds(count)(yield* readAll(session))) return yield* readAll(session);
      yield* Stream.runHead(
        Stream.filterEffect(committed, (entry) =>
          entry.session === session
            ? Effect.map(readAll(session), runEnds(count))
            : Effect.succeed(false),
        ),
      );
      return yield* readAll(session);
    }),
  );

// Collects the message of each warning logged where this layer is provided.
export const warningsInto = (lines: Array<string>) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") lines.push(String(Array.isArray(message) ? message[0] : message));
    }),
  ]);

export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
}).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const writeText = (path: string, content: string | Uint8Array) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* typeof content === "string"
      ? fs.writeFileString(path, content)
      : fs.writeFile(path, content);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const readBytes = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFile(path)).pipe(
    Effect.map((bytes) => new Uint8Array(bytes)),
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const isDirectory = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map(({ type }) => type === "Directory"),
    Effect.orElseSucceed(() => false),
    Effect.provide(BunFileSystem.layer),
  );

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof TranscriptApi.name>
  | Uses<typeof UiApi.name>
  | Scope.Scope
>;

export interface Session {
  readonly models: Models;
  // pico/prune's data directory.
  readonly data: string;
  // The session's INDEX.md, which pico/prune reads.
  readonly index: string;
  // Answers the next request with reply, and returns that request's input.
  readonly answer: (reply: ReplyOutput) => Effect.Effect<ReplyInput>;
  // The next request, left unanswered.
  readonly next: Effect.Effect<Request>;
  readonly reply: (request: Request, reply: ReplyOutput) => Effect.Effect<void>;
  // Waits until the tool call with this id runs; it runs until the run is interrupted.
  readonly held: (id: string) => Effect.Effect<void>;
}

export interface Options {
  // Leaves pico/prune out of the kernel.
  readonly withoutPrune?: boolean;
  // More handlers test/ui registers, which sorts after pico/prune.
  readonly more?: () => Effect.Effect<void, never, Hooks>;
  // The pico/models in the kernel in place of the double, such as the real one.
  readonly models?: Pick<Kernel.Enabled, "definition" | "settings">;
}

// The calls the tool-call handler of test/ui holds until the run is interrupted; it answers every
// other call with "ok".
const heldCalls = ["c2", "c3"];

// Starts a kernel in a temp directory, runs script as test/ui once every plugin is up, and stops
// the kernel when the script ends.
export const withSession = <A>(
  script: (session: Session) => Script<A>,
  options: Options = {},
  root?: string,
) =>
  Effect.gen(function* () {
    const dir = root ?? (yield* tempDir);
    const models = yield* scriptedModels;
    const started = new Map<string, Deferred.Deferred<void>>();
    for (const id of heldCalls) started.set(id, Deferred.makeUnsafe<void>());
    const data = `${dir}/prune`;
    const session: Session = {
      models,
      data,
      index: `${data}/${S1}/INDEX.md`,
      answer: (output) =>
        Effect.map(
          Effect.tap(Queue.take(models.requests), (request) =>
            Deferred.succeed(request.answer, output),
          ),
          ({ input }) => input,
        ),
      next: Queue.take(models.requests),
      reply: (request, output) => Effect.asVoid(Deferred.succeed(request.answer, output)),
      held: (id) => {
        const deferred = started.get(id);
        return deferred === undefined ? Effect.die(`${id} is not held`) : Deferred.await(deferred);
      },
    };
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* Hooks.on(
            LoopApi.hooks["tool-call"],
            (value) => {
              const hold = started.get(value.call.id);
              return hold === undefined
                ? Effect.succeed({ ...value, result: { failed: false, text: "ok" } })
                : Effect.andThen(Deferred.succeed(hold, undefined), Effect.never);
            },
            { stage: "extend" },
          );
          if (options.more !== undefined) yield* options.more();
          yield* Hooks.on(
            KernelApi.hooks.started,
            () =>
              Effect.asVoid(
                Effect.forkIn(
                  Effect.flatMap(Effect.exit(Effect.scoped(script(session))), (exit) =>
                    Deferred.done(done, exit),
                  ),
                  scope,
                ),
              ),
            { stage: "extend" },
          );
        }),
    });
    const paths = (name: string) => ({
      data: `${dir}/${name}`,
      user: `${dir}/user`,
      homedir: `${dir}/home`,
    });
    const plugins = [
      { definition: transcript, settings: {}, paths: paths("transcript") },
      {
        ...(options.models ?? { definition: models.definition, settings: {} }),
        paths: paths("models"),
      },
      { definition: loop, settings: {}, paths: paths("loop") },
      ...(options.withoutPrune === true
        ? []
        : [{ definition: prune, settings: {}, paths: paths("prune") }]),
      { definition: ui, settings: {}, paths: paths("ui") },
    ];
    yield* Effect.forEach(
      ["transcript", "models", "loop", "prune", "ui"],
      (name) =>
        Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.makeDirectory(`${dir}/${name}`, { recursive: true }),
        ),
      { discard: true },
    ).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);
    const value = yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
    return { value, seen: models.seen };
  });

export const { create, send, notify, interrupt } = LoopApi.actions;
