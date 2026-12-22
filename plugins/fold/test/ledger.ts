// Runs pico/fold on a real kernel with the real pico/transcript, pico/loop and pico/tools, beside a
// pico/models double whose requests wait until the test answers them.
import { afterAll, beforeAll, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { fold } from "@usepico/fold";
import { FoldApi } from "@usepico/fold/api";
import { type KernelOptions, type Mounted, type Script, withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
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

// Sets the daemon's local time zone to Asia/Shanghai, UTC+8 all year, for the tests of the calling
// file, so the TestClock's start, the epoch, shows in a ledger line as 1970-01-01T08:00:00+08:00.
export const inShanghai = () => {
  beforeAll(() => {
    vi.stubEnv("TZ", "Asia/Shanghai");
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });
};

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");

export interface Session {
  // Answers the next model request with reply, and returns that request's input.
  readonly answer: (reply: ReplyOutput) => Effect.Effect<ReplyInput>;
}

export interface Options extends Pick<KernelOptions, "dir" | "handlers"> {
  // More plugins in the kernel, each under its own data directory name.
  readonly plugins?: ReadonlyArray<Mounted>;
  // false runs the kernel without pico/fold.
  readonly fold?: boolean;
}

// Runs script on a kernel in a temp directory, or dir, once every plugin is up, with the handlers
// that handlers registers as test/ui.
export const withLedger = <A>(
  script: (session: Session) => Script<A>,
  { plugins = [], fold: on = true, ...options }: Options = {},
) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    return yield* withKernel(
      [
        ["transcript", transcript],
        ["models", models.definition],
        ["loop", loop],
        ["tools", tools],
        ...(on ? [["fold", fold] as const] : []),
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

type Tool = "ledger_write" | "ledger_invalidate" | "ledger_read" | "ledger_search";

// A reply that calls one ledger tool.
export const calling = (tool: Tool, input: Schema.Json) => calls(tool, input, `call_${tool}`);

// The newest tool result in messages, as the model reads it.
export const resultIn = (messages: ReadonlyArray<Message>) => {
  const result = messages.findLast(({ role }) => role === "result");
  const part = result?.parts.at(-1);
  if (result?.role !== "result" || part?.type !== "text") throw new Error("no tool result");
  return { failed: result.failed, text: part.text };
};

// The version a ledger_write or ledger_invalidate answered in the newest tool result of messages.
export const versionIn = (messages: ReadonlyArray<Message>) => {
  const { failed, text } = resultIn(messages);
  if (failed) throw new Error(`the call failed: ${text}`);
  return (JSON.parse(text) as { readonly version: number }).version;
};

// The text of the ledger notice that ends messages, or undefined when they do not end with one.
export const noticeIn = (messages: ReadonlyArray<Message>) => {
  const last = messages.at(-1);
  const part = last?.role === "user" ? last.parts.at(-1) : undefined;
  const prefix = "[from pico/fold]\n";
  return part?.type === "text" && part.text.startsWith(prefix)
    ? part.text.slice(prefix.length)
    : undefined;
};

export const render = (session: SessionId = S1) =>
  Effect.flatMap(Actions.call(LoopApi.actions.render, { session }), (rendered) =>
    "messages" in rendered ? Effect.succeed(rendered) : Effect.die("render answered NoSession"),
  );

export const { write, invalidate, read, search } = FoldApi.actions;

// The system part about ledger that pico/fold adds to every request.
export const rule = [
  "# Ledger",
  "Ledger entries outlast runs and come back in a <ledger> notice at the end of every request: one line per entry, newest first, with its key, #version, the time it was written and its summary, and [body] when ledger_read has more. The notice holds at most 8 KB and leaves out the oldest entries that do not fit. Keep there what later runs will need that your replies leave out. Writing a key that holds an entry replaces the entry; invalidate an entry once it is wrong or no longer matters. ledger_search searches every session's entries as of that session's latest request, including those its notice left out.",
].join("\n");

export const notice = (...lines: ReadonlyArray<string>) =>
  ["<ledger>", ...lines, "</ledger>"].join("\n");
