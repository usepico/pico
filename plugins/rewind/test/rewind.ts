// Runs pico/rewind on a real kernel with the real pico/transcript, pico/loop and pico/tools, beside a
// pico/models double whose requests wait until the test answers them, and a test plugin that calls
// the actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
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
import { type ModelRef, ModelsApi, type Reply } from "@usepico/models/api";
import { rewind } from "@usepico/rewind";
import { RewindApi } from "@usepico/rewind/api";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, type Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");

const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

type ReplyAction = typeof ModelsApi.actions.reply;
type ReplyInput = ReplyAction["input"]["Type"];
type ReplyOutput = ReplyAction["output"]["Type"];

interface Request {
  readonly input: ReplyInput;
  readonly answer: Deferred.Deferred<ReplyOutput, ActionFailed>;
}

export const text = (said: string): Reply => ({
  _tag: "Reply",
  model: fable,
  content: [{ type: "text", text: said }],
  stop: "end",
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
});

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
const untilRunEnds = (session: SessionId, count: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      const committed = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
      if (runEnds(count)(yield* readAll(session))) return;
      yield* Stream.runHead(
        Stream.filterEffect(committed, (entry) =>
          entry.session === session
            ? Effect.map(readAll(session), runEnds(count))
            : Effect.succeed(false),
        ),
      );
    }),
  );

type Needs = HandlerServices | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name>;

export interface Session {
  // The next model request, left unanswered.
  readonly next: Effect.Effect<Request>;
  // Sends S1's nth input, from 1, with words, and answers its seq.
  readonly send: (nth: number, words: string) => Effect.Effect<Seq, ActionFailed, Needs>;
  // Sends S1's nth input with words, answers its request with words in lower case, and waits until
  // its run ends; answers the input's seq.
  readonly turn: (nth: number, words: string) => Effect.Effect<Seq, ActionFailed, Needs>;
}

export interface Options {
  // The pico/transcript in the kernel in place of the real one.
  readonly transcript?: typeof transcript;
  // More plugins in the kernel, each under its own data directory name.
  readonly plugins?: ReadonlyArray<readonly [string, Kernel.Enabled["definition"]]>;
}

// Starts a kernel in a temp directory, runs script as test/ui once every plugin is up, stops the
// kernel when the script ends, and answers the script's value and each model request's input.
export const withSession = <A>(
  script: (
    session: Session,
  ) => Effect.Effect<A, ActionFailed, Needs | Uses<typeof RewindApi.name> | Scope.Scope>,
  options: Options = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const requests = yield* Queue.unbounded<Request>();
    const seen: Array<ReplyInput> = [];
    const models = Plugin.define(ModelsApi, {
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
    const send = (nth: number, words: string) =>
      Effect.flatMap(
        Actions.call(LoopApi.actions.send, {
          session: S1,
          id: InputId.make(`01KDVDNAZ9GMVY4WD7SY5WWXH${nth}`),
          text: words,
        }),
        (sent) =>
          sent._tag === "NoSession" ? Effect.die("no session S1") : Effect.succeed(sent.seq),
      );
    const session: Session = {
      next: Queue.take(requests),
      send,
      turn: (nth, words) =>
        Effect.gen(function* () {
          const seq = yield* send(nth, words);
          const { answer } = yield* Queue.take(requests);
          yield* Deferred.succeed(answer, text(words.toLowerCase()));
          yield* untilRunEnds(S1, nth);
          return seq;
        }),
    };
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(Plugin.api("test/ui", {}), {
      requires: [LoopApi, TranscriptApi, RewindApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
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
    const enabled: ReadonlyArray<readonly [string, Kernel.Enabled["definition"]]> = [
      ["transcript", options.transcript ?? transcript],
      ["models", models],
      ["loop", loop],
      ["tools", tools],
      ["rewind", rewind],
      ["ui", ui],
      ...(options.plugins ?? []),
    ];
    for (const [name] of enabled) yield* fs.makeDirectory(`${dir}/${name}`, { recursive: true });
    const plugins = enabled.map(([name, definition]) => ({
      definition,
      settings: {},
      paths: { data: `${dir}/${name}`, user: `${dir}/user`, homedir: `${dir}/home` },
    }));
    const value = yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
    return { value, seen };
  }).pipe(Effect.provide(BunFileSystem.layer));

export const create = Actions.call(LoopApi.actions.create, {
  id: S1,
  cwd: "/tmp/w",
  model: fable,
});

export const rewindTo = (input: Seq, session = S1) =>
  Actions.call(RewindApi.actions.to, { session, input });

export const messages = (seen: ReadonlyArray<ReplyInput>) => seen.map(({ messages }) => messages);
