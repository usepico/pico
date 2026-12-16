// Runs pico/workspaces on a real kernel with the real pico/transcript, pico/loop and pico/tools, a
// pico/models double whose requests the test answers, and a test plugin that runs the test's script.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Kernel from "@usepico/kernel";
import {
  type ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  Kernel as KernelService,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { type ModelRef, ModelsApi, type Reply, ToolCallId, ToolName } from "@usepico/models/api";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { workspaces } from "@usepico/workspaces";
import { WorkspacesApi } from "@usepico/workspaces/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");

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
  const definition = Plugin.define(ModelsApi, {
    setup: () =>
      Effect.succeed({
        check: { run: () => Effect.succeed(null) },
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

const replyWith = (content: Reply["content"]): ReplyOutput => ({
  _tag: "Reply",
  model: fable,
  content,
  stop: "end",
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
});

export const text = (said: string) => replyWith([{ type: "text", text: said }]);

export const calls = (name: string, input: Schema.Json) =>
  replyWith([{ type: "call", id: ToolCallId.make("call_1"), name: ToolName.make(name), input }]);

export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
}).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const isDirectory = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return (yield* fs.stat(path)).type === "Directory";
  }).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orElseSucceed(() => false),
  );

export type SystemPart = (typeof LoopApi.hooks.request.value.Type)["system"][number];

export interface Session {
  // Answers the session's next model request with output and returns that request's input.
  readonly answer: (output: ReplyOutput) => Effect.Effect<ReplyInput>;
  // The system parts of each request, with their priorities, as a filter handler sees them.
  readonly seen: ReadonlyArray<ReadonlyArray<SystemPart>>;
}

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  | HandlerServices
  | KernelService
  | Uses<typeof KernelApi.name>
  | Uses<typeof LoopApi.name>
  | Uses<typeof TranscriptApi.name>
  | Uses<typeof WorkspacesApi.name>
  | Scope.Scope
>;

export interface Settings {
  readonly tools?: boolean;
}

// Starts a kernel on dir with pico/workspaces' settings, runs script as test/ui once every plugin is
// up, and stops the kernel when the script ends. Each plugin keeps its data under dir/<name>, so a
// second call on the same dir restarts on that data.
export const asUi = <A>(
  dir: string,
  script: (session: Session) => Script<A>,
  settings: Settings = {},
) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    const seen: Array<ReadonlyArray<SystemPart>> = [];
    const session: Session = {
      seen,
      answer: (output) =>
        Effect.flatMap(Queue.take(models.requests), (request) =>
          Effect.as(Deferred.succeed(request.answer, output), request.input),
        ),
    };
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [KernelApi, LoopApi, TranscriptApi, WorkspacesApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* Hooks.on(
            LoopApi.hooks.request,
            (request) =>
              Effect.sync(() => {
                seen.push(request.system);
                return request;
              }),
            { stage: "filter" },
          );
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
    const enabled: ReadonlyArray<readonly [string, Kernel.Enabled["definition"], unknown]> = [
      ["transcript", transcript, {}],
      ["models", models.definition, {}],
      ["loop", loop, {}],
      ["tools", tools, {}],
      ["workspaces", workspaces, settings],
      ["ui", ui, {}],
    ];
    const fs = yield* FileSystem.FileSystem;
    for (const [name] of enabled) yield* fs.makeDirectory(`${dir}/${name}`, { recursive: true });
    const plugins = enabled.map(([name, definition, pluginSettings]) => ({
      definition,
      settings: pluginSettings,
      paths: { data: `${dir}/${name}`, user: `${dir}/user`, homedir: `${dir}/home` },
    }));
    return yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
  }).pipe(Effect.provide(BunFileSystem.layer));

export const create = (name: string, projects: ReadonlyArray<string>) =>
  Effect.map(Actions.call(WorkspacesApi.actions.create, { name, projects }), ({ id }) => id);

export const list = (archived?: boolean) =>
  Actions.call(WorkspacesApi.actions.list, archived === undefined ? {} : { archived });

// Calls an action by name with raw JSON, as a client does, so the action's input decoder sees it.
export const called = (name: string, input: Schema.Json) => KernelService.call(name, input);

// Creates a session in cwd and sends it a user message, which starts a run.
export const started = (session: SessionId, cwd: string, input = I1) =>
  Effect.andThen(
    Actions.call(LoopApi.actions.create, { id: session, cwd, model: fable }),
    Actions.call(LoopApi.actions.send, { session, id: input, text: "hi" }),
  );

const readAll = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1000 }),
    ({ entries }) => entries,
  );

// Waits, without polling, until the session has `count` run-end entries.
export const runEnds = (session: SessionId, count: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      const ended = (entries: ReadonlyArray<Entry>) =>
        entries.filter(({ kind }) => kind === "run-end").length >= count;
      const committed = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
      if (ended(yield* readAll(session))) return;
      yield* Stream.runHead(
        Stream.filterEffect(committed, (entry) =>
          entry.session === session ? Effect.map(readAll(session), ended) : Effect.succeed(false),
        ),
      );
    }),
  );

const resultOf = Schema.decodeUnknownSync(Schema.Struct({ text: Schema.String }));

// The text of each tool result of the session, in order.
export const results = (session: SessionId) =>
  Effect.map(readAll(session), (entries) =>
    entries.flatMap(({ kind, data }) => (kind === "tool-result" ? [resultOf(data).text] : [])),
  );
