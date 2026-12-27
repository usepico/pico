// Runs pico/fold on a real kernel with the real pico/transcript, pico/loop and pico/tools, beside a
// pico/models double whose requests wait until the test answers them, and a test plugin that answers
// tool calls.
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import { fold } from "@usepico/fold";
import { type Mounted, type Script, withKernel } from "@usepico/kernel/testing";
import { Hooks } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { type ReplyPart, ToolCallId, ToolName } from "@usepico/models/api";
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
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";

export { readAll } from "@usepico/loop/testing";
export { rule as ledgerRule } from "./ledger.ts";
export { fable, replyWith, text, user } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

const ids = [
  "01KDVDNAZ9GMVY4WD7SY5WWXHK",
  "01KDVDNAZFKHP1DQ6EJXHTHPZS",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QT",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QV",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QW",
].map((id) => InputId.make(id));

// The id of the session's nth input, from 1.
export const input = (nth: number): InputId => {
  const id = ids[nth - 1];
  if (id === undefined) throw new Error(`no input id ${nth}`);
  return id;
};

export const call = (id: string) =>
  ({
    type: "call",
    id: ToolCallId.make(id),
    name: ToolName.make("lpstat"),
    input: {},
  }) as const;

export const assistant = (parts: ReadonlyArray<ReplyPart>, native?: unknown) => ({
  role: "assistant",
  model: fable,
  parts,
  ...(native === undefined ? {} : { native }),
});

export const said = (words: string) => assistant([{ type: "text", text: words }]);

export const result = (id: string, failed: boolean, words: string) => ({
  role: "result",
  call: id,
  failed,
  parts: [{ type: "text", text: words }],
});

export const untilRunEnds = (session: SessionId, count: number) => until(session, runEnds(count));

export interface Session {
  // Answers the next request with reply, and returns that request's input.
  readonly answer: (reply: ReplyOutput) => Effect.Effect<ReplyInput>;
  // The next request, left unanswered.
  readonly next: Effect.Effect<HeldRequest>;
  readonly reply: (request: HeldRequest, reply: ReplyOutput) => Effect.Effect<void>;
  // Waits until the next tool call c0 or c2 runs; each runs until its run is interrupted.
  readonly held: Effect.Effect<void>;
}

export interface Options {
  // More handlers test/ui registers, which sorts after pico/fold.
  readonly more?: () => Effect.Effect<void, never, Hooks>;
  // More plugins in the kernel, each under its own data directory name.
  readonly plugins?: ReadonlyArray<Mounted>;
}

// Runs script on a kernel in a temp directory once every plugin is up.
export const withSession = <A>(script: (session: Session) => Script<A>, options: Options = {}) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    const started = yield* Queue.unbounded<void>();
    const session: Session = {
      answer: (output) => Effect.map(answer(models, output), ({ input }) => input),
      next: nextRequest(models),
      reply: (request, output) => Effect.asVoid(reply(request, output)),
      held: Queue.take(started),
    };
    const handlers = Effect.andThen(
      Hooks.on(
        LoopApi.hooks["tool-call"],
        (value) =>
          value.call.id === "c0" || value.call.id === "c2"
            ? Effect.andThen(Queue.offer(started, undefined), Effect.never)
            : Effect.succeed(
                value.call.name === "lpstat"
                  ? { ...value, result: { failed: false, text: "ok" } }
                  : value,
              ),
        { stage: "extend" },
      ),
      options.more?.() ?? Effect.void,
    );
    const value = yield* withKernel(
      [
        ["transcript", transcript],
        ["models", models.definition],
        ["loop", loop],
        ["tools", tools],
        ["fold", fold],
        ...(options.plugins ?? []),
      ],
      script(session),
      { handlers },
    );
    const seen: ReadonlyArray<ReplyInput> = models.seen;
    return { value, seen };
  });

export const { create, send, notify, interrupt } = LoopApi.actions;

// The system part about ended runs that pico/fold adds to every request.
export const rule = [
  "# Ended runs",
  "A run starts at a user message and ends at your last reply to it. When a run completes, later requests keep only the user messages and the last reply of that run and every run before it; its tool calls and their results are gone. Write each last reply so the next run can rely on it, or keep what that run needs in the ledger.",
].join("\n");
