// Runs pico/ask on a real kernel with the real pico/transcript, pico/loop, pico/tools, pico/jobs,
// pico/sessions, pico/session-tools, pico/rewind and the daemon halves pico/ask requires, a pico/models double whose
// requests the test answers, and a test plugin that runs the test's script.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ask } from "@usepico/ask";
import { composerUi } from "@usepico/composer-ui";
import { conversationUi } from "@usepico/conversation-ui";
import { jobs } from "@usepico/jobs";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { type ActionFailed, Actions } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { type ModelRef } from "@usepico/models/api";
import { type ScriptedModels } from "@usepico/models/testing";
import { rewind } from "@usepico/rewind";
import { sessions } from "@usepico/sessions";
import { sessionTools } from "@usepico/session-tools";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId } from "@usepico/transcript/api";
import { ui } from "@usepico/ui";

export { tempDir } from "@usepico/kernel/testing";
export { readAll, runEnds, toolResults, until } from "@usepico/loop/testing";
export { answer, calls, nextRequest, reply, scriptedModels, text } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const I3 = InputId.make("01KDVDNB02ZXW1S5TTKEWWQ4B9");

type Definition = Kernel.Enabled["definition"];

export interface Options {
  readonly dir?: string;
  readonly sessions?: false | Definition;
}

// Starts a kernel on dir, or a temp directory, runs script once every plugin is up, and stops the
// kernel when the script ends. A second call on the same dir restarts on its data.
export const asUi = <A, E = ActionFailed>(
  models: ScriptedModels,
  script: Script<A, E>,
  options: Options = {},
) =>
  withKernel(
    [
      ["transcript", transcript],
      ["models", models.definition],
      ["loop", loop],
      ["tools", tools],
      ["jobs", jobs],
      ["rewind", rewind],
      ["ui", ui],
      ["conversation-ui", conversationUi],
      ["composer-ui", composerUi],
      ...(options.sessions === false ? [] : [["sessions", options.sessions ?? sessions] as const]),
      ...(options.sessions === false ? [] : [["session-tools", sessionTools] as const]),
      ["ask", ask],
    ],
    script,
    options.dir === undefined ? {} : { dir: options.dir },
  );

const opus: ModelRef = { provider: "anthropic", model: "claude-opus-9", effort: "high" };

const create = (session: SessionId, cwd: string) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd, model: opus });

export const started = (session: SessionId, cwd: string, said = "start") =>
  Effect.andThen(
    create(session, cwd),
    Actions.call(LoopApi.actions.send, { session, id: I1, text: said }),
  );

export const kindsOf = (entries: ReadonlyArray<Entry>) => entries.map(({ kind }) => kind);

export const questions = [
  {
    question: "Which model reviews commands?",
    options: [{ label: "The cheap one", detail: "About 2 s each" }, { label: "The session's" }],
  },
  { question: "Show refused commands in the conversation?", options: [{ label: "Yes" }] },
  { question: "What should happen on a timeout?" },
] as const;

export const userTexts = (input: {
  readonly messages: ReadonlyArray<{
    readonly role: string;
    readonly parts: ReadonlyArray<unknown>;
  }>;
}) =>
  input.messages
    .filter(({ role }) => role === "user")
    .map(({ parts }) =>
      parts
        .map((part) =>
          Schema.is(Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }))(part)
            ? part.text
            : "",
        )
        .join(""),
    );

// The ask the conversation still shows, read from the entries as the requirement words it: the
// newest ask that no rewind hides and no message that is not a notice follows.
export const openAsk = (entries: ReadonlyArray<Entry>) => {
  // The conversation goes on after the entry a rewind names, so what it hides is what was hidden as of
  // that entry and everything between that entry and the rewind.
  const hiddenAt = (at: number): ReadonlyArray<{ from: number; to: number }> => {
    const rewind = entries.findLast(({ seq, kind }) => kind === "rewind" && seq <= at);
    if (rewind === undefined) return [];
    const after = (rewind.data as { after: number }).after;
    return [...hiddenAt(after), { from: after + 1, to: rewind.seq }];
  };
  const rewinds = hiddenAt(Infinity);
  const shown = entries.filter(
    ({ seq, kind }) =>
      kind !== "rewind" && !rewinds.some(({ from, to }) => from <= seq && seq < to),
  );
  const ask = shown.filter(({ kind }) => kind === "pico/ask/ask").at(-1);
  if (ask === undefined) return null;
  const moved = shown.some(
    ({ seq, kind, data }) =>
      seq > ask.seq && kind === "input" && (data as { notice?: boolean }).notice !== true,
  );
  return moved
    ? null
    : { seq: ask.seq, questions: (ask.data as { questions: ReadonlyArray<unknown> }).questions };
};
