import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { ThreadId } from "./thread-id.ts";

export { Asked, AsideEntry, asideKind, Shared } from "./entry.ts";
export { ThreadId } from "./thread-id.ts";

const Answered = Schema.TaggedStruct("Answered", { thread: ThreadId, answer: Schema.String });
const Sent = Schema.TaggedStruct("Shared", {
  text: Schema.String,
  input: LoopApi.actions.notify.output,
});
const NoSession = Schema.TaggedStruct("NoSession", {});
const NoThread = Schema.TaggedStruct("NoThread", {});

const session = SessionId.annotate({ description: "The session's id" });

export const AsideApi = Plugin.api("pico/aside", {
  actions: {
    ask: Action.command({
      description:
        "Ask a side question about a session's conversation, in a thread beside it, without adding to the conversation the session's model reads. The session's model gets the request the session would send now, as pico/loop/render answers it, with the thread's newest 20 earlier exchanges and the question appended; model, system, tools and cacheKey stay as rendered, so a provider's prompt cache can reuse the session's prompt. No tool runs: when the reply calls tools, each call gets a failed result and the model is asked once more. The ask does not wait for the session's run, and the run does not wait for it. Asks and shares on one thread run one at a time, so each sees the exchanges before it. Writes one aside entry with the question and the answer to the session, which pico/loop turns into no message, and answers Answered with the thread and answer, the text of the model's last reply, which is empty when the model wrote no text. Answers NoThread, calling no model, when the session has no exchange in that thread. Answers NoSession, calling no model, when the session does not exist. pico/loop/delete stops each ask of the session that is running when the delete starts; that ask answers NoSession, and an entry it wrote is deleted with the session. Fails and writes nothing when the model call fails.",
      timeout: Duration.minutes(30),
      input: Schema.Struct({
        session,
        thread: Schema.optionalKey(
          ThreadId.annotate({
            description: "A thread ask answered earlier; leave it out to start a new thread",
          }),
        ),
        question: Schema.String.annotate({ description: "The question, as the user wrote it" }),
      }),
      output: Schema.Union([Answered, NoSession, NoThread]),
    }),
    share: Action.command({
      description:
        "Send the session's model what an aside thread settled. The session's model gets the request ask would send, with an instruction in place of a question: write a message to the agent working in the session about what from the thread matters for its work, stressing note when given. Tool calls in its reply are refused as in ask. The text of the reply goes to the session with pico/loop/notify, without asking for confirmation, so the session's model reads it after a first line [from pico/aside]; an open run takes it without being interrupted, and an idle session starts a run, as notify says. Writes one aside entry with the text, notify's answer and the model's token usage, and answers Shared with text and input, notify's answer as given. Answers NoThread, calling no model, when the session has no exchange in that thread. Answers NoSession, calling no model, when the session does not exist. pico/loop/delete stops each share of the session that is running when the delete starts; that share answers NoSession and sends nothing more, and a notice it sent is deleted with the session. Fails and sends nothing when the model call fails or its reply holds no text.",
      timeout: Duration.minutes(30),
      input: Schema.Struct({
        session,
        thread: ThreadId.annotate({ description: "The thread to share, as ask answered it" }),
        note: Schema.optionalKey(
          Schema.String.annotate({ description: "What the user wants the message to stress" }),
        ),
      }),
      output: Schema.Union([Sent, NoSession, NoThread]),
    }),
  },
});
