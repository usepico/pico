// Runs pico/aside on a real kernel with the real pico/transcript and pico/loop, beside a pico/models
// double whose requests wait until the test answers them, and a test plugin that adds a system part
// and a tool to each request, runs that tool's calls, and runs the script.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { aside } from "@usepico/aside";
import { AsideApi, type ThreadId } from "@usepico/aside/api";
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
import { transcript } from "@usepico/transcript";
import { type Entry, type Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");

export const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

export const system = "You help with printers.";
export const lpstat = {
  name: ToolName.make("lpstat"),
  description: "Show the printer queue.",
  input: { type: "object", properties: {} },
};

const UiApi = Plugin.api("test/ui", {});

type ReplyAction = typeof ModelsApi.actions.reply;
export type ReplyInput = ReplyAction["input"]["Type"];
type ReplyOutput = ReplyAction["output"]["Type"];

export interface Request {
  readonly input: ReplyInput;
  readonly answer: Deferred.Deferred<ReplyOutput, ActionFailed>;
}

export const call = (id: string) =>
  ({ type: "call", id: ToolCallId.make(id), name: lpstat.name, input: {} }) as const;

export const replyWith = (content: ReadonlyArray<ReplyPart>): Reply => ({
  _tag: "Reply",
  model: fable,
  content,
  stop: "end",
  usage: { input: 10, output: 5, cacheRead: 3, cacheWrite: 1 },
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

export const asides = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "aside").map(({ data }) => data);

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

// Lets every other fiber take many turns, for a check that something did not happen.
export const settle = Effect.repeat(Effect.yieldNow, { times: 200 });

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof TranscriptApi.name>
  | Uses<typeof AsideApi.name>
  | Scope.Scope
>;

export interface Kit {
  // Answers the next model request with reply, and returns that request's input.
  readonly answer: (reply: ReplyOutput) => Effect.Effect<ReplyInput>;
  // The next model request, left unanswered.
  readonly next: Effect.Effect<Request>;
  readonly reply: (request: Request, reply: ReplyOutput) => Effect.Effect<void>;
  // Every model request so far, in the order they arrived.
  readonly seen: ReadonlyArray<ReplyInput>;
  // The id of each tool call the session's runs ran, in order.
  readonly ran: ReadonlyArray<string>;
  // How many pico/transcript/read calls pico/aside made for aside entries.
  readonly asideReads: () => number;
  // Waits until the held tool call with this id runs, and returns what finishes it with a text.
  readonly held: (id: string) => Effect.Effect<(text: string) => Effect.Effect<void>>;
  // Sends S1 its nth input, from 1, with text.
  readonly send: (
    nth: number,
    text: string,
  ) => Effect.Effect<Seq, ActionFailed, HandlerServices | Uses<typeof LoopApi.name>>;
}

interface Hold {
  readonly started: Deferred.Deferred<void>;
  readonly text: Deferred.Deferred<string>;
}

const inputIds = [
  "01KDVDNAZ9GMVY4WD7SY5WWXHK",
  "01KDVDNAZFKHP1DQ6EJXHTHPZS",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QT",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QV",
].map((id) => InputId.make(id));

// Starts a kernel in a temp directory, runs script as test/ui once every plugin is up, and stops
// the kernel when the script ends. The tool calls in held wait until the test finishes them; every
// other call is answered "ok".
export const withKernel = <A>(
  script: (kit: Kit) => Script<A>,
  options: {
    readonly held?: ReadonlyArray<string>;
    // Runs in pico/loop's deleted hook after pico/aside's handler.
    readonly onDeleted?: (kit: Kit) => Script<void>;
    // Runs in the handler of each pico/models/reply call, before the request is seen.
    readonly onReply?: Effect.Effect<void>;
  } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const requests = yield* Queue.unbounded<Request>();
    const seen: Array<ReplyInput> = [];
    const ran: Array<string> = [];
    let asideReads = 0;
    const models = Plugin.define(ModelsApi, {
      setup: () =>
        Effect.succeed({
          check: { run: () => Effect.succeed({ contextWindow: null }) },
          reply: {
            run: (input: ReplyInput) =>
              Effect.gen(function* () {
                if (options.onReply !== undefined) yield* options.onReply;
                const answer = yield* Deferred.make<ReplyOutput, ActionFailed>();
                seen.push(input);
                yield* Queue.offer(requests, { input, answer });
                return yield* Deferred.await(answer);
              }),
          },
        }),
    });
    const holds = new Map<string, Hold>();
    for (const id of options.held ?? [])
      holds.set(id, { started: Deferred.makeUnsafe<void>(), text: Deferred.makeUnsafe<string>() });
    const kit: Kit = {
      answer: (output) =>
        Effect.map(
          Effect.tap(Queue.take(requests), (request) => Deferred.succeed(request.answer, output)),
          ({ input }) => input,
        ),
      next: Queue.take(requests),
      reply: (request, output) => Effect.asVoid(Deferred.succeed(request.answer, output)),
      seen,
      ran,
      asideReads: () => asideReads,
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
          Actions.call(LoopApi.actions.send, {
            session: S1,
            id: inputIds[nth - 1] ?? InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QZ"),
            text: words,
          }),
          (sent) =>
            sent._tag === "NoSession" ? Effect.die("no session S1") : Effect.succeed(sent.seq),
        ),
    };
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi, AsideApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* Hooks.on(
            LoopApi.hooks.request,
            (request) =>
              Effect.succeed({
                ...request,
                system: [...request.system, { priority: 100, text: system }],
                tools: [...request.tools, lpstat],
              }),
            { stage: "extend" },
          );
          yield* Hooks.on(
            LoopApi.hooks["tool-call"],
            (value) =>
              Effect.gen(function* () {
                ran.push(value.call.id);
                const hold = holds.get(value.call.id);
                const words = hold === undefined ? "ok" : yield* awaitHold(hold);
                return { ...value, result: { failed: false, text: words } };
              }),
            { stage: "extend" },
          );
          yield* Hooks.on(
            KernelApi.hooks["action-call"],
            (value) =>
              Effect.sync(() => {
                if (
                  value.call.by === "pico/aside" &&
                  value.call.action === "pico/transcript/read" &&
                  value.decision._tag === "Continue" &&
                  isAsideRead(value.decision.input)
                )
                  asideReads += 1;
                return value;
              }),
            { stage: "extend" },
          );
          const { onDeleted } = options;
          if (onDeleted !== undefined)
            yield* Hooks.on(
              LoopApi.hooks.deleted,
              (deleted) => Effect.as(Effect.scoped(onDeleted(kit)), deleted),
              { stage: "filter" },
            );
          yield* Hooks.on(
            KernelApi.hooks.started,
            () =>
              Effect.asVoid(
                Effect.forkIn(
                  Effect.flatMap(Effect.exit(Effect.scoped(script(kit))), (exit) =>
                    Deferred.done(done, exit),
                  ),
                  scope,
                ),
              ),
            { stage: "extend" },
          );
        }),
    });
    const enabled = [
      ["transcript", transcript],
      ["models", models],
      ["loop", loop],
      ["aside", aside],
      ["ui", ui],
    ] as const;
    for (const [name] of enabled) yield* fs.makeDirectory(`${dir}/${name}`);
    const plugins = enabled.map(([name, definition]) => ({
      definition,
      settings: {},
      paths: { data: `${dir}/${name}`, user: `${dir}/user`, homedir: `${dir}/home` },
    }));
    return yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
  }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));

const isAsideRead = Schema.is(
  Schema.Struct({ where: Schema.Struct({ values: Schema.Tuple([Schema.Literal("aside")]) }) }),
);

const awaitHold = (hold: Hold) =>
  Effect.andThen(Deferred.succeed(hold.started, undefined), Deferred.await(hold.text));

export const create = (session = S1) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp/w", model: fable });

export const render = (session = S1) =>
  Effect.flatMap(Actions.call(LoopApi.actions.render, { session }), (rendered) =>
    "_tag" in rendered ? Effect.die("render answered NoSession") : Effect.succeed(rendered),
  );

export const ask = (question: string, thread?: typeof AsideApi.actions.ask.input.Type.thread) =>
  Actions.call(AsideApi.actions.ask, {
    session: S1,
    question,
    ...(thread === undefined ? {} : { thread }),
  });

// S1 with input A answered "reply to A" in a run that ended Done.
export const afterA = (kit: Kit) =>
  Effect.gen(function* () {
    yield* create();
    yield* kit.send(1, "A");
    yield* kit.answer(text("reply to A"));
    yield* untilRunEnds(S1, 1);
  });

// The text of each message's text parts, one string per message.
export const texts = (messages: ReplyInput["messages"]) =>
  messages.map(({ parts }) =>
    parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(""),
  );

// The failure of a call that should fail.
export const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.flatMap(Effect.result(effect), (result) =>
    result._tag === "Failure" ? Effect.succeed(result.failure) : Effect.die("the call succeeded"),
  );

export const share = (thread: ThreadId, note?: string) =>
  Actions.call(AsideApi.actions.share, {
    session: S1,
    thread,
    ...(note === undefined ? {} : { note }),
  });

// S1 after A, with one exchange in a thread: q1 answered a1. Returns the thread and the request
// that asked q1.
export const withExchange = (kit: Kit) =>
  Effect.gen(function* () {
    yield* afterA(kit);
    const asking = yield* Effect.forkChild(ask("q1"));
    const request = yield* kit.answer(text("a1"));
    const output = yield* Fiber.join(asking);
    if (output._tag !== "Answered") return yield* Effect.die(`ask answered ${output._tag}`);
    return { thread: output.thread, asked: request };
  });
