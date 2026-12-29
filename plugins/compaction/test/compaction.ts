// Runs pico/compaction on a real kernel with the real pico/transcript, pico/loop and pico/rewind,
// beside a pico/models double whose requests wait until the test answers them, and a test plugin
// that adds a system part and a tool to each request, runs that tool's calls, and runs the script.
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { compaction } from "@usepico/compaction";
import { completion } from "@usepico/completion";
import { CompactionApi } from "@usepico/compaction/api";
import { type Script, tempDir, withKernel as boot } from "@usepico/kernel/testing";
import {
  type ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  KernelApi,
  type PluginName,
  type Uses,
} from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { readAll as readSession, runEnds, until, withoutStartedAt } from "@usepico/loop/testing";
import {
  ModelsApi,
  type ModelRef,
  type Reply,
  type ReplyPart,
  ToolCallId,
  ToolName,
  type Usage,
} from "@usepico/models/api";
import {
  answer,
  fable,
  type HeldRequest,
  nextRequest,
  type ReplyInput,
  type ReplyOutput,
  reply,
  scriptedModels,
} from "@usepico/models/testing";
import { rewind } from "@usepico/rewind";
import { transcript } from "@usepico/transcript";
import { type Entry, type Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";

export { fable, type HeldRequest, type ReplyInput } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");

const window = 200_000;

const system = "You help with printers.";
const lpstat = {
  name: ToolName.make("lpstat"),
  description: "Show the printer queue.",
  input: { type: "object", properties: {} },
};

const call = (id: string) =>
  ({ type: "call", id: ToolCallId.make(id), name: lpstat.name, input: {} }) as const;

// Usage whose input, cacheRead and cacheWrite add up to the share of the window given, a tenth,
// six tenths and three tenths of it; output, which the request did not send, adds a little more.
export const filled = (share: number): Usage => {
  const sent = Math.round(share * window);
  const input = Math.round(sent / 10);
  const cacheRead = Math.round((sent * 6) / 10);
  return { input, output: 50, cacheRead, cacheWrite: sent - input - cacheRead };
};

export const replyWith = (content: ReadonlyArray<ReplyPart>, usage = filled(0.1)): Reply => ({
  _tag: "Reply",
  model: fable,
  content,
  stop: "end",
  usage,
});

export const text = (said: string, usage?: Usage) =>
  replyWith([{ type: "text", text: said }], usage);

export const calling = (id: string, usage?: Usage) => replyWith([call(id)], usage);

export const failure = (message: string): ReplyOutput => ({
  _tag: "Error",
  model: fable,
  error: { _tag: "Rejected", message },
});

export const readAll = (session: SessionId = S1) => readSession(session);

export const compactions = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "compaction");

export const completions = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "completion").map(({ data }) => withoutStartedAt(data));

// Waits, without polling, until the session has count run-end entries.
export const untilRunEnds = (count: number, session: SessionId = S1) =>
  until(session, runEnds(count));

// Waits, without polling, until the session has count compaction entries.
export const untilCompactions = (count: number, session: SessionId = S1) =>
  until(session, (entries) => compactions(entries).length >= count);

// Lets every other fiber take many turns, for a check that something did not happen.
export const settle = Effect.repeat(Effect.yieldNow, { times: 200 });

export interface Kit {
  // The next model request, left unanswered.
  readonly next: Effect.Effect<HeldRequest>;
  // Answers the next model request with reply, and returns that request's input.
  readonly answer: (reply: ReplyOutput) => Effect.Effect<ReplyInput>;
  readonly reply: (request: HeldRequest, reply: ReplyOutput) => Effect.Effect<void>;
  // Every model request so far, in the order they arrived.
  readonly seen: ReadonlyArray<ReplyInput>;
  // The id of each tool call the session's runs ran, in order.
  readonly ran: ReadonlyArray<string>;
  // Sends S1 its nth input, from 1, with text, and returns the input's seq.
  readonly send: (
    nth: number,
    text: string,
  ) => Effect.Effect<Seq, ActionFailed, HandlerServices | Uses<typeof LoopApi.name>>;
  // Waits until the held tool call with this id runs.
  readonly holding: (id: string) => Effect.Effect<void>;
}

const inputIds = Array.from({ length: 9 }, (_, at) =>
  InputId.make(`01KDVDNAZ9GMVY4WD7SY5WWXH${at + 1}`),
);

export interface Options {
  readonly contextWindow?: number | null;
  // The window of a model, in place of contextWindow's for it.
  readonly windows?: (model: ModelRef) => number | null | undefined;
  // Plugins the plugins hook takes out for every session.
  readonly without?: ReadonlyArray<PluginName>;
  // Tool calls with these ids wait until the run is interrupted.
  readonly held?: ReadonlyArray<string>;
  // Runs in pico/kernel's action-call hook before pico/compaction's first pico/transcript/write.
  readonly beforeWrite?: Script<void>;
  // Runs in pico/kernel's action-call hook before each pico/models/check that pico/compaction
  // makes; when it fails, the check is denied.
  readonly beforeCheck?: Effect.Effect<
    void,
    ActionFailed,
    HandlerServices | Uses<typeof TranscriptApi.name>
  >;
  // Sees the input of each pico/transcript/read that pico/compaction makes.
  readonly onRead?: (input: typeof TranscriptApi.actions.read.input.Type) => void;
  // Runs in a filter handler of pico/loop's request hook, so before every final handler, with the
  // number of requests rendered so far, from 1.
  readonly beforeRequest?: (nth: number) => Effect.Effect<void>;
  // Runs in a final handler of pico/loop's deleted hook, so after pico/compaction's handler and
  // before the session's entries are deleted.
  readonly whileDeleting?: Effect.Effect<void>;
  // A tail part every request gets.
  readonly tail?: string;
}

// Starts a kernel in a temp directory, runs script once every plugin is up, and stops the kernel
// when the script ends. Every tool call that is not held is answered "ok".
export const withKernel = <A>(script: (kit: Kit) => Script<A>, options: Options = {}) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const models = yield* scriptedModels;
    const ran: Array<string> = [];
    const holds = new Map(
      (options.held ?? []).map((id) => [id, Deferred.makeUnsafe<void>()] as const),
    );
    const contextWindow = options.contextWindow === undefined ? window : options.contextWindow;
    const windowed: typeof models.definition = {
      ...models.definition,
      setup: () =>
        Effect.map(models.definition.setup(), (handlers) => ({
          ...handlers,
          check: {
            run: ({ model }) => {
              const own = options.windows?.(model);
              return Effect.succeed({ contextWindow: own === undefined ? contextWindow : own });
            },
          },
        })),
    };
    const kit: Kit = {
      next: nextRequest(models),
      answer: (output) => Effect.map(answer(models, output), ({ input }) => input),
      reply: (request, output) => Effect.asVoid(reply(request, output)),
      seen: models.seen,
      ran,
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
      holding: (id) => {
        const started = holds.get(id);
        return started === undefined ? Effect.die(`${id} is not held`) : Deferred.await(started);
      },
    };
    const handlers = Effect.gen(function* () {
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.succeed({
            ...request,
            system: [...request.system, { priority: 100, text: system }],
            tail: [
              ...request.tail,
              ...(options.tail === undefined ? [] : [{ priority: 100, text: options.tail }]),
            ],
            tools: [...request.tools, lpstat],
          }),
        { stage: "extend" },
      );
      let rendered = 0;
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.as(
            Effect.suspend(() => {
              rendered += 1;
              return options.beforeRequest?.(rendered) ?? Effect.void;
            }),
            request,
          ),
        { stage: "filter" },
      );
      yield* Hooks.on(
        LoopApi.hooks.plugins,
        (value) =>
          Effect.succeed({
            ...value,
            plugins: value.plugins.filter((plugin) => !(options.without ?? []).includes(plugin)),
          }),
        { stage: "filter" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (value) => Effect.as(options.whileDeleting ?? Effect.void, value),
        { stage: "final" },
      );
      yield* Hooks.on(
        LoopApi.hooks["tool-call"],
        (value) =>
          Effect.gen(function* () {
            ran.push(value.call.id);
            const started = holds.get(value.call.id);
            if (started === undefined) return { ...value, result: { failed: false, text: "ok" } };
            return yield* Effect.andThen(Deferred.succeed(started, undefined), Effect.never);
          }),
        { stage: "extend" },
      );
      let beforeWrite = options.beforeWrite;
      yield* Hooks.on(
        KernelApi.hooks["action-call"],
        (value) =>
          Effect.gen(function* () {
            if (
              beforeWrite !== undefined &&
              value.call.by === CompactionApi.name &&
              value.call.action === TranscriptApi.actions.write.name
            ) {
              const once = beforeWrite;
              beforeWrite = undefined;
              yield* Effect.scoped(once);
            }
            if (
              value.decision._tag === "Continue" &&
              value.call.by === CompactionApi.name &&
              value.call.action === TranscriptApi.actions.read.name
            )
              options.onRead?.(
                value.decision.input as typeof TranscriptApi.actions.read.input.Type,
              );
            if (
              options.beforeCheck !== undefined &&
              value.call.by === CompactionApi.name &&
              value.call.action === ModelsApi.actions.check.name
            )
              yield* options.beforeCheck;
            return value;
          }),
        { stage: "extend" },
      );
    });
    return yield* boot(
      [
        ["transcript", transcript],
        ["models", windowed],
        ["loop", loop],
        ["completion", completion],
        ["compaction", compaction],
        ["rewind", rewind],
      ],
      script(kit),
      { dir, handlers },
    );
  });

export const create = (session = S1) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp/w", model: fable });

export const render = (session = S1) =>
  Effect.flatMap(Actions.call(LoopApi.actions.render, { session }), (rendered) =>
    "_tag" in rendered ? Effect.die("render answered NoSession") : Effect.succeed(rendered),
  );

export const compact = (session = S1) => Actions.call(CompactionApi.actions.compact, { session });

// The text of each message's text parts, one string per message, with the role in front and the
// id of each call or result.
export const shown = (messages: ReplyInput["messages"]) =>
  messages.map((message) => {
    const words = message.parts
      .map((part) =>
        part.type === "text" ? part.text : part.type === "call" ? `call ${part.id}` : "",
      )
      .join("");
    return message.role === "result"
      ? `result ${message.call}: ${words}`
      : `${message.role}: ${words}`;
  });

export const isSummaryRequest = (input: ReplyInput) => {
  const last = input.messages.at(-1);
  return (
    last?.role === "user" &&
    last.parts.some(
      (part) =>
        part.type === "text" && part.text.startsWith("Write a summary of the conversation above"),
    )
  );
};

// The failure of a call that should fail.
export const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.flatMap(Effect.result(effect), (result) =>
    result._tag === "Failure" ? Effect.succeed(result.failure) : Effect.die("the call succeeded"),
  );
