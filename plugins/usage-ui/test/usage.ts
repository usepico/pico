// Runs pico/usage-ui on a real kernel with the real pico/transcript, and writes sessions as pico/loop stores them.
import * as Effect from "effect/Effect";
import { conversationUi } from "@usepico/conversation-ui";
import { type ActionFailed, Actions, type HandlerServices, type Uses } from "@usepico/kernel-api";
import { type Script, withKernel } from "@usepico/kernel/testing";
import type { ModelRef, Usage } from "@usepico/models/api";
import { transcript } from "@usepico/transcript";
import ui from "@usepico/ui";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";
import usageUi from "@usepico/usage-ui";
import { UsageUiApi } from "@usepico/usage-ui/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");

export const fable: ModelRef = {
  provider: "anthropic",
  model: "claude-fable-5",
};
export const harbor: ModelRef = {
  provider: "acme",
  model: "harbor-2",
  effort: "high",
};

type Write = (typeof TranscriptApi.actions.write.input.Type)["entries"];
type NewEntry = Write[number];

export const message = (text: string): NewEntry => ({
  kind: "input",
  key: `in-${text}`,
  data: { from: "pico/server", text },
});

export const notice = (text: string): NewEntry => ({
  kind: "input",
  key: `notice-${text}`,
  data: { from: "acme/news", text, notice: true },
});

export const replyOf = (usage: Usage, model: ModelRef = fable, startedAt?: number): NewEntry => ({
  kind: "model-result",
  data: {
    _tag: "Reply",
    model,
    content: [],
    stop: "end",
    usage,
    seen: 1,
    ...(startedAt === undefined ? {} : { startedAt }),
  },
});

export const storedAt = 1_000_000;

// A reply that took ms milliseconds, when the entries are stored at storedAt.
export const tookMs = (usage: Usage, ms: number): NewEntry => replyOf(usage, fable, storedAt - ms);

export const failedReply = (startedAt?: number): NewEntry => ({
  kind: "model-result",
  data: {
    _tag: "Error",
    model: fable,
    error: { _tag: "Rejected", message: "no" },
    seen: 1,
    ...(startedAt === undefined ? {} : { startedAt }),
  },
});

export const compaction: NewEntry = {
  kind: "completion",
  data: { purpose: "compaction", usage: { input: 9999 } },
};

export const used = (input: number, output: number, cost?: number): Usage => ({
  input,
  output,
  cacheRead: input * 10,
  cacheWrite: input * 2,
  ...(cost === undefined ? {} : { cost }),
});

export const inSession = <A, E>(
  script: (
    written: (
      session: SessionId,
      entries: Write,
    ) => Effect.Effect<
      ReadonlyArray<Seq>,
      ActionFailed,
      HandlerServices | Uses<typeof TranscriptApi.name>
    >,
  ) => Script<A, E>,
) =>
  withKernel(
    [
      ["ui", ui],
      ["transcript", transcript],
      ["conversation-ui", conversationUi],
      ["usage-ui", usageUi],
    ],
    script((session, entries) =>
      Actions.call(TranscriptApi.actions.create, {
        id: session,
        cwd: "/tmp/harbor",
      }).pipe(
        Effect.andThen(Actions.call(TranscriptApi.actions.write, { session, entries })),
        Effect.flatMap((answer) =>
          answer._tag === "Written" ? Effect.succeed(answer.seqs) : Effect.die(answer),
        ),
      ),
    ),
  );

export const seqAt = (seqs: ReadonlyArray<Seq>, at: number): Seq => Seq.make(seqs[at] ?? -1);

export const usageOf = (session: SessionId, seq: Seq) =>
  Actions.call(UsageUiApi.actions.usage, { session, seq });
