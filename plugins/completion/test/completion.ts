// Runs pico/completion on a real kernel with the real pico/transcript and pico/loop, beside a
// pico/models double whose requests wait until the test answers them, and a test plugin that adds a
// system part and a tool to each loop request and runs that tool's calls.
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { completion } from "@usepico/completion";
import { CompletionApi } from "@usepico/completion/api";
import { type Script, withKernel as boot } from "@usepico/kernel/testing";
import {
  ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  KernelApi,
  type Uses,
} from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { readAll as readSession, runEnds, until } from "@usepico/loop/testing";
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
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";

export { fable, type ReplyOutput } from "@usepico/models/testing";

export const user = (said: string) =>
  ({ role: "user", parts: [{ type: "text", text: said }] }) as const;

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");

export const lpstat = {
  name: ToolName.make("lpstat"),
  description: "Show the printer queue.",
  input: { type: "object", properties: {} },
};

export const call = (id: string) =>
  ({ type: "call", id: ToolCallId.make(id), name: lpstat.name, input: {} }) as const;

export const usage = { input: 10, output: 5, cacheRead: 3, cacheWrite: 1 };

export const replyWith = (content: ReadonlyArray<ReplyPart>): Reply => ({
  _tag: "Reply",
  model: fable,
  content,
  stop: "end",
  usage,
});

export const text = (said: string) => replyWith([{ type: "text", text: said }]);

export const rejected = (message: string): ReplyOutput => ({
  _tag: "Error",
  model: fable,
  error: { _tag: "Rejected", message },
});

export const readAll = (session: SessionId = S1) => readSession(session);

export const completions = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "completion").map(({ data }) => data);

export const untilRunEnds = (count: number, session: SessionId = S1) =>
  until(session, runEnds(count));

export const untilCompletions = (count: number, session: SessionId = S1) =>
  until(session, (entries) => completions(entries).length >= count);

export const settle = Effect.repeat(Effect.yieldNow, { times: 200 });

export interface Kit {
  readonly next: Effect.Effect<HeldRequest>;
  readonly answer: (reply: ReplyOutput) => Effect.Effect<ReplyInput>;
  readonly reply: (request: HeldRequest, reply: ReplyOutput) => Effect.Effect<void>;
  readonly seen: ReadonlyArray<ReplyInput>;
  // The id of each tool call the session's runs ran, in order.
  readonly ran: ReadonlyArray<string>;
  // How many pico/models/reply requests were interrupted before they were answered.
  readonly interrupted: () => number;
  // Waits until the held tool call with this id runs, and returns what lets it finish.
  readonly holding: (id: string) => Effect.Effect<Effect.Effect<void>>;
  readonly send: (
    nth: number,
    text: string,
  ) => Effect.Effect<void, ActionFailed, HandlerServices | Uses<typeof LoopApi.name>>;
}

export interface Options {
  readonly held?: ReadonlyArray<string>;
  // Fails every pico/models/reply with this message.
  readonly refuse?: string;
  // Runs in pico/kernel's action-call hook before pico/completion's pico/transcript/write.
  readonly beforeWrite?: Effect.Effect<void, never, Hooks | HandlerServices>;
}

const inputIds = ["01KDVDNAZ9GMVY4WD7SY5WWXHK", "01KDVDNAZFKHP1DQ6EJXHTHPZS"].map((id) =>
  InputId.make(id),
);

export const withKernel = <A>(script: (kit: Kit) => Script<A>, options: Options = {}) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    const ran: Array<string> = [];
    let interrupted = 0;
    const holds = new Map(
      (options.held ?? []).map(
        (id) =>
          [
            id,
            { started: Deferred.makeUnsafe<void>(), release: Deferred.makeUnsafe<void>() },
          ] as const,
      ),
    );
    const watched: typeof models.definition = {
      ...models.definition,
      setup: (settings) =>
        Effect.map(models.definition.setup(settings), (handlers) => ({
          ...handlers,
          reply: {
            run: (input, call) =>
              options.refuse === undefined
                ? Effect.onInterrupt(handlers.reply.run(input, call), () =>
                    Effect.sync(() => void (interrupted += 1)),
                  )
                : Effect.fail(ActionFailed.failed(options.refuse)),
          },
        })),
    };
    const kit: Kit = {
      next: nextRequest(models),
      answer: (output) => Effect.map(answer(models, output), ({ input }) => input),
      reply: (request, output) => Effect.asVoid(reply(request, output)),
      seen: models.seen,
      ran,
      interrupted: () => interrupted,
      holding: (id) => {
        const hold = holds.get(id);
        return hold === undefined
          ? Effect.die(`${id} is not held`)
          : Effect.as(
              Deferred.await(hold.started),
              Deferred.succeed(hold.release, undefined).pipe(Effect.asVoid),
            );
      },
      send: (nth, words) =>
        Effect.flatMap(
          Actions.call(LoopApi.actions.send, {
            session: S1,
            id: inputIds[nth - 1] ?? InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QZ"),
            text: words,
          }),
          (sent) => (sent._tag === "NoSession" ? Effect.die("no session S1") : Effect.void),
        ),
    };
    const handlers = Effect.gen(function* () {
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) => Effect.succeed({ ...request, tools: [...request.tools, lpstat] }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks["tool-call"],
        (value) =>
          Effect.gen(function* () {
            ran.push(value.call.id);
            const hold = holds.get(value.call.id);
            if (hold !== undefined) {
              yield* Deferred.succeed(hold.started, undefined);
              yield* Deferred.await(hold.release);
            }
            return { ...value, result: { failed: false, text: "ok" } };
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
              value.call.by === CompletionApi.name &&
              value.call.action === TranscriptApi.actions.write.name
            ) {
              const once = beforeWrite;
              beforeWrite = undefined;
              yield* once;
            }
            return value;
          }),
        { stage: "extend" },
      );
    });
    return yield* boot(
      [
        ["transcript", transcript],
        ["models", watched],
        ["loop", loop],
        ["completion", completion],
      ],
      script(kit),
      { handlers },
    );
  });

export const create = (session = S1) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp/w", model: fable });

export const render = (session = S1) =>
  Effect.flatMap(Actions.call(LoopApi.actions.render, { session }), (rendered) =>
    "_tag" in rendered ? Effect.die("render answered NoSession") : Effect.succeed(rendered),
  );

export const run = (
  input: Omit<typeof CompletionApi.actions.run.input.Type, "session" | "purpose"> & {
    readonly session?: SessionId;
    readonly purpose?: string;
  },
) => Actions.call(CompletionApi.actions.run, { session: S1, purpose: "guard", ...input });

export const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.flatMap(Effect.result(effect), (result) =>
    result._tag === "Failure" ? Effect.succeed(result.failure) : Effect.die("the call succeeded"),
  );
