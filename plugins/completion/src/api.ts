import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, ActionFailed, Actions, Plugin } from "@usepico/kernel-api";
import {
  assistantMessage,
  callsOf,
  type Message,
  ModelsApi,
  type Reply,
} from "@usepico/models/api";
import { SessionId } from "@usepico/transcript/api";
import { readRequests } from "@usepico/stats/api";

export { CompletionEntry, completionKind } from "./entry.ts";

const NoSession = Schema.TaggedStruct("NoSession", {});

export const CompletionApi = Plugin.api("pico/completion", {
  actions: {
    run: Action.define({
      description:
        "Send one request to a model for a session and write one completion entry into the session's transcript with the purpose, the model and the reply's usage, or the error when the provider answered one. Takes the input of pico/models/reply, plus session and purpose, and answers what pico/models/reply answers, tool calls included: no tool runs, and a caller that wants an answer to a call sends the request again. It keeps no conversation: to go on, render the conversation with pico/loop/render and send its messages again with each call. It never retries: a call sends one request and, unless it fails as below, writes one entry. A model pico/models/check refuses, or a failing provider action, fails the call with that message and writes nothing. Answers NoSession, sending no request, when the session does not exist, and when it was deleted by the time the reply arrived, dropping the reply. Stopping the call while the request is out cancels the request and writes nothing. A plugin that needs a model's reply for a session calls this, not pico/models/reply, so that the session records what the reply used; only pico/loop sends requests without it.",
      timeout: Duration.minutes(12),
      input: Schema.Struct({
        session: SessionId,
        purpose: Schema.NonEmptyString.annotate({
          description:
            "What the reply is for, such as aside, in a word that readers of the completion entries group by",
        }),
        ...ModelsApi.actions.reply.input.fields,
      }),
      output: Schema.Union([...ModelsApi.actions.reply.output.members, NoSession]),
    }),
    requests: readRequests,
  },
});

const refusedCalls = (reply: Reply, refusal: string): ReadonlyArray<Message> => [
  assistantMessage(reply),
  ...callsOf(reply.content).map(({ id }): Message => ({
    role: "result",
    call: id,
    failed: true,
    parts: [{ type: "text", text: refusal }],
  })),
];

type Request = typeof CompletionApi.actions.run.input.Type;

export const runRefusingTools = (request: Request, refusal: string) =>
  Effect.gen(function* () {
    const send = (messages: Request["messages"]) =>
      Actions.call(CompletionApi.actions.run, { ...request, messages });
    const first = yield* send(request.messages);
    if (first._tag !== "Reply" || callsOf(first.content).length === 0) return first;
    return yield* send([...request.messages, ...refusedCalls(first, refusal)]);
  }).pipe(
    Effect.flatMap((answer) =>
      answer._tag === "Error"
        ? ActionFailed.failed(`the model call failed: ${answer.error.message}`)
        : Effect.succeed(answer),
    ),
  );
