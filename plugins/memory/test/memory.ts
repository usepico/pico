// Runs pico/memory on a real kernel with the real pico/transcript, pico/loop and pico/tools, beside a
// pico/models double whose requests wait until the test answers them.
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { type KernelOptions, type Mounted, type Script, withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { memory } from "@usepico/memory";
import { MemoryApi } from "@usepico/memory/api";
import type { Message } from "@usepico/models/api";
import {
  answer,
  calls,
  fable,
  type ReplyInput,
  type ReplyOutput,
  scriptedModels,
} from "@usepico/models/testing";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";

export { text } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");

export interface Session {
  // Answers the next model request with reply, and returns that request's input.
  readonly answer: (reply: ReplyOutput) => Effect.Effect<ReplyInput>;
}

export interface Options extends Pick<KernelOptions, "dir" | "handlers"> {
  // More plugins in the kernel, each under its own data directory name.
  readonly plugins?: ReadonlyArray<Mounted>;
  // false runs the kernel without pico/memory.
  readonly memory?: boolean;
}

// Runs script on a kernel in a temp directory, or dir, once every plugin is up, with the handlers
// that handlers registers as test/ui.
export const withMemory = <A>(
  script: (session: Session) => Script<A>,
  { plugins = [], memory: on = true, ...options }: Options = {},
) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    return yield* withKernel(
      [
        ["transcript", transcript],
        ["models", models.definition],
        ["loop", loop],
        ["tools", tools],
        ...(on ? [["memory", memory] as const] : []),
        ...plugins,
      ],
      script({ answer: (output) => Effect.map(answer(models, output), ({ input }) => input) }),
      options,
    );
  });

export const create = (session: SessionId = S1) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp/w", model: fable });

let inputs = 0;

// Sends session a message and answers its seq.
export const send = (words: string, session: SessionId = S1) =>
  Effect.flatMap(
    Actions.call(LoopApi.actions.send, {
      session,
      id: InputId.make(`01KDVDNAZ9GMVY4WD7SY5W${String((inputs += 1)).padStart(4, "0")}`),
      text: words,
    }),
    (sent) =>
      sent._tag === "Sent" ? Effect.succeed(sent.seq) : Effect.die(`send answered ${sent._tag}`),
  );

export const runsEnded = (count: number, session: SessionId = S1) => until(session, runEnds(count));

type Tool = "memory_write" | "memory_forget" | "memory_read";

// A reply that calls one memory tool.
export const calling = (tool: Tool, input: Schema.Json) => calls(tool, input, `call_${tool}`);

// The newest tool result in messages, as the model reads it.
export const resultIn = (messages: ReadonlyArray<Message>) => {
  const result = messages.findLast(({ role }) => role === "result");
  const part = result?.parts.at(-1);
  if (result?.role !== "result" || part?.type !== "text") throw new Error("no tool result");
  return { failed: result.failed, text: part.text };
};

// The version a memory_write or memory_forget answered in the newest tool result of messages.
export const versionIn = (messages: ReadonlyArray<Message>) => {
  const { failed, text } = resultIn(messages);
  if (failed) throw new Error(`the call failed: ${text}`);
  return (JSON.parse(text) as { readonly version: number }).version;
};

// The text of the memory notice that ends messages, or undefined when they do not end with one.
export const noticeIn = (messages: ReadonlyArray<Message>) => {
  const last = messages.at(-1);
  const part = last?.role === "user" ? last.parts.at(-1) : undefined;
  const prefix = "[from pico/memory]\n";
  return part?.type === "text" && part.text.startsWith(prefix)
    ? part.text.slice(prefix.length)
    : undefined;
};

export const render = (session: SessionId = S1) =>
  Effect.flatMap(Actions.call(LoopApi.actions.render, { session }), (rendered) =>
    "messages" in rendered ? Effect.succeed(rendered) : Effect.die("render answered NoSession"),
  );

export const { write, forget, read } = MemoryApi.actions;

// The system part pico/memory adds to every request.
export const rule = [
  "# Memory",
  "Memory entries outlast runs and come back in a <memory> notice at the end of every request: one line per entry, newest first, with its key, #version, the run that wrote it and its summary, and [body] when memory_read has more. The notice holds at most 8 KB and leaves out the oldest entries that do not fit. Keep there what later runs will need that your replies leave out. Writing a key that holds an entry replaces the entry; forget an entry once it is wrong or no longer matters.",
].join("\n");

export const notice = (...lines: ReadonlyArray<string>) =>
  ["<memory>", ...lines, "</memory>"].join("\n");
