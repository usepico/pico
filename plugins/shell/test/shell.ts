// Runs pico/shell on a real kernel with the real pico/transcript, pico/loop, pico/tools and
// pico/jobs, a pico/models double whose requests the test answers, and a test plugin that runs the
// test's script. Commands run as real processes.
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
  ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  type Kernel as KernelService,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { JobsApi } from "@usepico/jobs/api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { type ModelRef, ModelsApi, type Reply, ToolCallId, ToolName } from "@usepico/models/api";
import { shell } from "@usepico/shell";
import { ShellApi } from "@usepico/shell/api";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");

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

export const nextRequest = (models: ScriptedModels) => Queue.take(models.requests);

export const answer = (models: ScriptedModels, output: ReplyOutput) =>
  Effect.tap(nextRequest(models), (request) => Deferred.succeed(request.answer, output));

export const reply = (request: Request, output: ReplyOutput) =>
  Deferred.succeed(request.answer, output);

export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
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
  | Uses<typeof ShellApi.name>
  | Scope.Scope
>;

type Definition = Kernel.Enabled["definition"];

// Starts a kernel on dir, runs script as test/ui once every plugin is up, and stops the kernel
// when the script ends, as the daemon stops. Each plugin keeps its data under dir, so a second
// call starts again on it.
export const asUi = <A>(
  dir: string,
  models: ScriptedModels,
  script: Script<A>,
  options: { readonly jobs?: Definition } = {},
) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [KernelApi, LoopApi, TranscriptApi, JobsApi, ShellApi],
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
      ["transcript", transcript],
      ["models", models.definition],
      ["loop", loop],
      ["tools", tools],
      ["jobs", options.jobs ?? jobs],
      ["shell", shell],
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

// pico/jobs, except that its first `failures` finish calls fail, as when it answers late.
export const failingFinish = (failures: number) => {
  let left = failures;
  const definition: typeof jobs = {
    ...jobs,
    setup: (settings) =>
      Effect.map(jobs.setup(settings), (handlers) => ({
        ...handlers,
        finish: {
          run: (input, call) =>
            Effect.suspend(() =>
              left-- > 0
                ? Effect.fail(ActionFailed.failed("pico/jobs is busy"))
                : handlers.finish.run(input, call),
            ),
        },
      })),
  };
  return definition;
};

// pico/jobs, except that its first `losses` start calls record the job and then fail, as when the
// answer is lost.
export const lostStart = (losses: number) => {
  let left = losses;
  const definition: typeof jobs = {
    ...jobs,
    setup: (settings) =>
      Effect.map(jobs.setup(settings), (handlers) => ({
        ...handlers,
        start: {
          run: (input, call) =>
            Effect.flatMap(handlers.start.run(input, call), (output) =>
              left-- > 0
                ? Effect.fail(ActionFailed.failed("the answer was lost"))
                : Effect.succeed(output),
            ),
        },
      })),
  };
  return definition;
};

// pico/jobs, except that start never answers; called says when the first start came in.
export const hangingStart = Effect.map(Deferred.make<void>(), (called) => {
  const definition: typeof jobs = {
    ...jobs,
    setup: (settings) =>
      Effect.map(jobs.setup(settings), (handlers) => ({
        ...handlers,
        start: { run: () => Effect.andThen(Deferred.succeed(called, undefined), Effect.never) },
      })),
  };
  return { definition, called };
});

export const create = (session: SessionId, cwd: string) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd, model: fable });

// Creates the session in cwd and sends it a user message, which starts a run.
export const started = (cwd: string, session: SessionId = S1, said = "跑一下") =>
  Effect.andThen(
    create(session, cwd),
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

export const notices = (entries: ReadonlyArray<Entry>) =>
  entries.filter(
    (entry) =>
      entry.kind === "input" &&
      entry.data !== null &&
      typeof entry.data === "object" &&
      "notice" in entry.data,
  );

export const toolResults = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "tool-result").map(({ data }) => data);

// Runs one bash tool call with input through the model in a session already created, and returns
// the tool-result entry's data and the text of the request that carried it.
export const bashCall = (
  models: ScriptedModels,
  session: SessionId,
  input: Schema.Json,
  id: InputId = I1,
) =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.send, { session, id, text: "run it" });
    yield* answer(models, calls("bash", input));
    const next = yield* nextRequest(models);
    yield* reply(next, text("ok"));
    const entries = yield* until(session, (all) => toolResults(all).length > 0 && runEnds(1)(all));
    return { result: toolResults(entries).at(-1), request: next.input };
  });

const Meta = Schema.fromJsonString(Schema.Struct({ command: Schema.String }));

// Each command dir of pico/shell under dir whose wrapper has started, with its command and pid. The
// wrapper leads its process group, so its pid is the group's id.
export const commandDirs = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = `${dir}/shell`;
    const found: Array<{
      readonly path: string;
      readonly pid: number;
      readonly pgid: number;
      readonly command: string;
    }> = [];
    for (const group of yield* fs.readDirectory(root)) {
      if (group === "live") continue;
      for (const id of yield* fs.readDirectory(`${root}/${group}`)) {
        const path = `${root}/${group}/${id}`;
        if (!(yield* fs.exists(`${path}/pid`))) continue;
        const { command } = Schema.decodeUnknownSync(Meta)(
          yield* fs.readFileString(`${path}/meta.json`),
        );
        const pid = Number((yield* fs.readFileString(`${path}/pid`)).trim());
        found.push({ path, pid, pgid: pid, command });
      }
    }
    return found;
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

// The pids of the processes in process group pgid, from ps.
export const groupPids = (pgid: number) =>
  Effect.promise(async () => {
    const ps = Bun.spawn(["ps", "-A", "-o", "pid=,pgid="], { stdio: ["ignore", "pipe", "ignore"] });
    const lines = (await new Response(ps.stdout).text()).trim().split("\n");
    return lines
      .map((line) => line.trim().split(/\s+/u).map(Number))
      .filter(([, group]) => group === pgid)
      .map(([pid]) => pid);
  });

export const fileText = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const fileExists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );
