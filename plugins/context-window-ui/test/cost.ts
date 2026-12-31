// Runs pico/context-window-ui on a real kernel with the real pico/transcript, and writes sessions as pico/loop and pico/completion store them.
import * as Effect from "effect/Effect";
import { compaction } from "@usepico/compaction";
import { completion } from "@usepico/completion";
import { composerUi } from "@usepico/composer-ui";
import contextWindowUi from "@usepico/context-window-ui";
import { ContextWindowUiApi } from "@usepico/context-window-ui/api";
import { type ActionFailed, Actions, type HandlerServices, type Uses } from "@usepico/kernel-api";
import { type Script, withKernel } from "@usepico/kernel/testing";
import loop from "@usepico/loop";
import { models } from "@usepico/models";
import type { ModelRef, Usage } from "@usepico/models/api";
import { rewind } from "@usepico/rewind";
import { transcript } from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { ui } from "@usepico/ui";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");

const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

type Write = (typeof TranscriptApi.actions.write.input.Type)["entries"];
export type NewEntry = Write[number];

const usage = (cost?: number): Usage => ({
  input: 100,
  output: 10,
  cacheRead: 0,
  cacheWrite: 0,
  ...(cost === undefined ? {} : { cost }),
});

export const reply = (cost?: number): NewEntry => ({
  kind: "model-result",
  data: { _tag: "Reply", model: fable, content: [], stop: "end", usage: usage(cost), seen: 1 },
});

export const failedReply: NewEntry = {
  kind: "model-result",
  data: { _tag: "Error", model: fable, error: { _tag: "Rejected", message: "no" }, seen: 1 },
};

export const completed = (purpose: string, cost?: number): NewEntry => ({
  kind: "completion",
  data: { purpose, model: fable, usage: usage(cost) },
});

export const failedCompletion: NewEntry = {
  kind: "completion",
  data: { purpose: "title", model: fable, error: { _tag: "Rejected", message: "no" } },
};

export const input: NewEntry = {
  kind: "input",
  key: "in-1",
  data: { from: "pico/server", text: "fix login" },
};

export const inKernel = <A, E>(
  script: (
    write: (
      session: SessionId,
      entries: Write,
    ) => Effect.Effect<void, ActionFailed, HandlerServices | Uses<typeof TranscriptApi.name>>,
  ) => Script<A, E>,
) =>
  withKernel(
    [
      ["ui", ui],
      ["composer-ui", composerUi],
      ["compaction", compaction],
      ["completion", completion],
      ["loop", loop],
      ["models", models],
      ["rewind", rewind],
      ["transcript", transcript],
      ["context-window-ui", contextWindowUi],
    ],
    script((session, entries) =>
      Actions.call(TranscriptApi.actions.create, { id: session, cwd: "/tmp/harbor" }).pipe(
        Effect.andThen(Actions.call(TranscriptApi.actions.write, { session, entries })),
        Effect.flatMap((answer) => (answer._tag === "Written" ? Effect.void : Effect.die(answer))),
      ),
    ),
  );

export const costOf = (session: SessionId) =>
  Actions.call(ContextWindowUiApi.actions.cost, { session });
