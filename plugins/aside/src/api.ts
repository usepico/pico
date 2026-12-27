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

export const AsideApi = Plugin.api("pico/aside", {
  actions: {
    ask: Action.define({
      description:
        "Ask the session's model a side question about the session's conversation, in a thread beside it; the conversation does not change. The model gets the request the session would send now, as pico/loop/render answers it, with the thread's newest 20 exchanges and the question appended, and its tool calls do not run. Neither the ask nor the session's run waits for the other; asks and shares on one thread run one at a time. Writes an aside entry, and a completion entry with purpose aside for each model request, and answers Answered with the thread and the text of the model's last reply, empty when it has none. Answers NoThread when the session has no exchange in that thread, and NoSession when the session does not exist or a delete of it starts during the ask. Fails, writing no aside entry, when the model call fails.",
      timeout: Duration.minutes(30),
      input: Schema.Struct({
        session: SessionId,
        thread: Schema.optionalKey(
          ThreadId.annotate({
            description: "A thread an earlier ask answered; leave it out to start a new thread",
          }),
        ),
        question: Schema.String.annotate({ description: "The question, as the user wrote it" }),
      }),
      output: Schema.Union([Answered, NoSession, NoThread]),
    }),
    share: Action.define({
      description:
        "Have the session's model write the session a message about what in an aside thread matters for its work, stressing note when given, and send it with pico/loop/notify without asking for confirmation. The model gets the request ask would send, and its tool calls do not run. Writes an aside entry, and a completion entry with purpose aside for each model request, and answers Shared with the text and notify's answer. Answers NoThread when the session has no exchange in that thread, and NoSession when the session does not exist or a delete of it starts during the share. Fails, sending nothing and writing no aside entry, when the model call fails or its reply has no text.",
      timeout: Duration.minutes(30),
      input: Schema.Struct({
        session: SessionId,
        thread: ThreadId.annotate({ description: "A thread ask answered" }),
        note: Schema.optionalKey(
          Schema.String.annotate({ description: "What the user wants the message to stress" }),
        ),
      }),
      output: Schema.Union([Sent, NoSession, NoThread]),
    }),
  },
});
