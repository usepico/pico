// Runs pico/aside on a real kernel with the real pico/transcript and pico/loop, beside a pico/models
// double whose requests wait until the test answers them, and a test plugin that adds a system part
// and a tool to each request, runs that tool's calls, and runs the script.
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { aside } from "@usepico/aside";
import { AsideApi, type ThreadId } from "@usepico/aside/api";
import { completion } from "@usepico/completion";
import { type Script, withKernel as boot } from "@usepico/kernel/testing";
import {
  type ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  KernelApi,
  type Uses,
} from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until, withoutStartedAt } from "@usepico/loop/testing";
import { type Reply, type ReplyPart, ToolCallId, ToolName } from "@usepico/models/api";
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
import { transcript } from "@usepico/transcript";
import { type Entry, type Seq, SessionId } from "@usepico/transcript/api";

export { readAll } from "@usepico/loop/testing";
export { fable, type ReplyInput, user } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

export const system = "You help with printers.";
export const lpstat = {
  name: ToolName.make("lpstat"),
  description: "Show the printer queue.",
  input: { type: "object", properties: {} },
};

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

export const said = (words: string) => ({
  role: "assistant",
  model: fable,
  parts: [{ type: "text", text: words }],
});

export const asides = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "aside").map(({ data }) => data);

export const completions = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "completion").map(({ data }) => withoutStartedAt(data));

// Waits, without polling, until the session has count run-end entries.
export const untilRunEnds = (session: SessionId, count: number) => until(session, runEnds(count));

// Lets every other fiber take many turns, for a check that something did not happen.
export const settle = Effect.repeat(Effect.yieldNow, { times: 200 });

export interface Kit {
  // Answers the next model request with reply, and returns that request's input.
  readonly answer: (reply: ReplyOutput) => Effect.Effect<ReplyInput>;
  // The next model request, left unanswered.
  readonly next: Effect.Effect<HeldRequest>;
  readonly reply: (request: HeldRequest, reply: ReplyOutput) => Effect.Effect<void>;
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

// Starts a kernel in a temp directory, runs script once every plugin is up, and stops the kernel
// when the script ends. The tool calls in held wait until the test finishes them; every other call
// is answered "ok".
export const withKernel = <A>(
  script: (kit: Kit) => Script<A>,
  options: {
    readonly held?: ReadonlyArray<string>;
    // Runs in pico/loop's deleted hook after pico/aside's handler.
    readonly onDeleted?: (kit: Kit) => Script<void>;
    // Runs in the handler of each pico/models/reply call, before the request is seen.
    readonly onReply?: Effect.Effect<void>;
    // Runs in pico/kernel's action-call hook before each pico/transcript/write of pico/aside.
    readonly beforeWrite?: Script<void>;
    // A tail part every request gets.
    readonly tail?: string;
  } = {},
) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    const onReply = options.onReply ?? Effect.void;
    const ran: Array<string> = [];
    let asideReads = 0;
    const holds = new Map<string, Hold>();
    for (const id of options.held ?? [])
      holds.set(id, { started: Deferred.makeUnsafe<void>(), text: Deferred.makeUnsafe<string>() });
    const kit: Kit = {
      answer: (output) => Effect.map(answer(models, output), ({ input }) => input),
      next: nextRequest(models),
      reply: (request, output) => Effect.asVoid(reply(request, output)),
      seen: models.seen,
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
          Effect.gen(function* () {
            if (
              options.beforeWrite !== undefined &&
              value.call.by === "pico/aside" &&
              value.call.action === "pico/transcript/write"
            )
              yield* Effect.scoped(options.beforeWrite);
            return value;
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
    });
    const replying: typeof models.definition = {
      ...models.definition,
      setup: () =>
        Effect.map(models.definition.setup(), (handlers) => ({
          ...handlers,
          reply: { run: (input, call) => Effect.andThen(onReply, handlers.reply.run(input, call)) },
        })),
    };
    return yield* boot(
      [
        ["transcript", transcript],
        ["models", replying],
        ["loop", loop],
        ["completion", completion],
        ["aside", aside],
      ],
      script(kit),
      { handlers },
    );
  });

const isAsideRead = Schema.is(
  Schema.Struct({ where: Schema.Struct({ values: Schema.Tuple([Schema.Literal("aside")]) }) }),
);

const awaitHold = (hold: Hold) =>
  Effect.andThen(Deferred.succeed(hold.started, undefined), Deferred.await(hold.text));

const create = (session = S1) =>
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
