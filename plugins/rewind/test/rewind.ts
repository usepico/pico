// Runs pico/rewind on a real kernel with the real pico/transcript, pico/loop and pico/tools, and
// pico/prune when asked, beside a pico/models double whose requests wait until the test answers
// them, and a test plugin that calls the actions and answers tool calls.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";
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
import { rewind } from "@usepico/rewind";
import { RewindApi } from "@usepico/rewind/api";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, type Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");

const ids = [
  "01KDVDNAZ9GMVY4WD7SY5WWXHK",
  "01KDVDNAZFKHP1DQ6EJXHTHPZS",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QT",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QV",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QW",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QX",
].map((id) => InputId.make(id));

// The id of the session's nth input, from 1.
const inputId = (nth: number): InputId => {
  const id = ids[nth - 1];
  if (id === undefined) throw new Error(`no input id ${nth}`);
  return id;
};

export const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

const UiApi = Plugin.api("test/ui", {});

type ReplyAction = typeof ModelsApi.actions.reply;
export type ReplyInput = ReplyAction["input"]["Type"];
type ReplyOutput = ReplyAction["output"]["Type"];

export interface Request {
  readonly input: ReplyInput;
  readonly answer: Deferred.Deferred<ReplyOutput, ActionFailed>;
}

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

export const call = (id: string) =>
  ({ type: "call", id: ToolCallId.make(id), name: ToolName.make("lpstat"), input: {} }) as const;

export const replyWith = (content: ReadonlyArray<ReplyPart>): Reply => ({
  _tag: "Reply",
  model: fable,
  content,
  stop: "end",
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
});

export const text = (said: string) => replyWith([{ type: "text", text: said }]);

export const user = (said: string) => ({ role: "user", parts: [{ type: "text", text: said }] });

export const said = (words: string) => ({
  role: "assistant",
  model: fable,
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

export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
}).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const writeText = (path: string, content: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(path, content);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof TranscriptApi.name>
  | Uses<typeof RewindApi.name>
  | Scope.Scope
>;

export interface Session {
  // The session's INDEX.md, which pico/prune reads.
  readonly index: string;
  // Answers the next request with reply, and returns that request's input.
  readonly answer: (reply: ReplyOutput) => Effect.Effect<ReplyInput>;
  // The next request, left unanswered.
  readonly next: Effect.Effect<Request>;
  readonly reply: (request: Request, reply: ReplyOutput) => Effect.Effect<void>;
  // Waits until the held tool call with this id runs, and returns what finishes it with a text.
  readonly held: (id: string) => Effect.Effect<(text: string) => Effect.Effect<void>>;
  // Sends the session's nth input, from 1, with text.
  readonly send: (
    nth: number,
    text: string,
  ) => Effect.Effect<Seq, ActionFailed, HandlerServices | Uses<typeof LoopApi.name>>;
}

export interface Options {
  // Puts a pico/rewind with no request handler, whose to fails, in place of the real one, so the
  // requests are those of a kernel without pico/rewind while test/ui can still require it.
  readonly withoutRewind?: boolean;
  // Puts pico/prune in the kernel.
  readonly withPrune?: boolean;
  // The tool calls the tool-call handler of test/ui holds until the test finishes them; it answers
  // every other call with "ok".
  readonly held?: ReadonlyArray<string>;
  // More handlers test/ui registers.
  readonly more?: () => Effect.Effect<void, never, Hooks>;
  // The pico/transcript in the kernel in place of the real one.
  readonly transcript?: typeof transcript;
  // The pico/models in the kernel in place of the double, such as the real one.
  readonly models?: Pick<Kernel.Enabled, "definition" | "settings">;
  // More plugins in the kernel, each under its own data directory name.
  readonly plugins?: ReadonlyArray<readonly [string, Kernel.Enabled["definition"]]>;
}

const rewindOff = Plugin.define(RewindApi, {
  setup: () => Effect.succeed({ to: { run: () => Effect.die("pico/rewind is off") } }),
});

interface Hold {
  readonly started: Deferred.Deferred<void>;
  readonly text: Deferred.Deferred<string>;
}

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
    const holds = new Map<string, Hold>();
    for (const id of options.held ?? [])
      holds.set(id, { started: Deferred.makeUnsafe<void>(), text: Deferred.makeUnsafe<string>() });
    const session: Session = {
      index: `${dir}/prune/${S1}/INDEX.md`,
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
        const hold = holds.get(id);
        return hold === undefined
          ? Effect.die(`${id} is not held`)
          : Effect.as(Deferred.await(hold.started), (words: string) =>
              Effect.asVoid(Deferred.succeed(hold.text, words)),
            );
      },
      send: (nth, words) =>
        Effect.flatMap(
          Actions.call(LoopApi.actions.send, { session: S1, id: inputId(nth), text: words }),
          (sent) =>
            sent._tag === "NoSession" ? Effect.die("no session S1") : Effect.succeed(sent.seq),
        ),
    };
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi, RewindApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* Hooks.on(
            LoopApi.hooks["tool-call"],
            (value) => {
              const hold = holds.get(value.call.id);
              return hold === undefined
                ? Effect.succeed({ ...value, result: { failed: false, text: "ok" } })
                : Effect.andThen(
                    Deferred.succeed(hold.started, undefined),
                    Effect.map(Deferred.await(hold.text), (words) => ({
                      ...value,
                      result: { failed: false, text: words },
                    })),
                  );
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
    const plain = (definition: Kernel.Enabled["definition"]) => ({ definition, settings: {} });
    const enabled: ReadonlyArray<
      readonly [string, Pick<Kernel.Enabled, "definition" | "settings">]
    > = [
      ["transcript", plain(options.transcript ?? transcript)],
      ["models", options.models ?? plain(models.definition)],
      ["loop", plain(loop)],
      ["tools", plain(tools)],
      ...(options.withPrune === true ? [["prune", plain(prune)] as const] : []),
      ["rewind", plain(options.withoutRewind === true ? rewindOff : rewind)],
      ["ui", plain(ui)],
      ...(options.plugins ?? []).map(([name, definition]) => [name, plain(definition)] as const),
    ];
    const fs = yield* FileSystem.FileSystem;
    for (const [name] of enabled) yield* fs.makeDirectory(`${dir}/${name}`, { recursive: true });
    const plugins = enabled.map(([name, plugin]) => ({
      ...plugin,
      paths: { data: `${dir}/${name}`, user: `${dir}/user`, homedir: `${dir}/home` },
    }));
    const value = yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
    return { value, seen: models.seen };
  }).pipe(Effect.provide(BunFileSystem.layer));

export const create = Actions.call(LoopApi.actions.create, {
  id: S1,
  cwd: "/tmp/w",
  model: fable,
});

export const rewindTo = (input: Seq, session = S1) =>
  Actions.call(RewindApi.actions.to, { session, input });

export const messages = (seen: ReadonlyArray<ReplyInput>) => seen.map(({ messages }) => messages);

// Writes an Anthropic API key the way omp does, so the real pico/models reads it from its authFile.
export const authFile = (dir: string) =>
  Effect.promise(async () => {
    const file = `${dir}/agent.db`;
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    await auth.credentials.set("anthropic", { type: "api_key", key: "sk-ant-test-0123456789" });
    auth.close();
    return file;
  });
