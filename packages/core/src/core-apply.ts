import * as Effect from "effect/Effect";
import type {
  ActionResult,
  CallPart,
  Entry,
  Message,
  ModelResult,
  Outcome,
  Seq,
} from "@pico/plugin-api";
import type { ResultText } from "./result-text.ts";
import type { Built } from "./session-context.ts";

type Reply = Extract<ModelResult, { readonly _tag: "Reply" }>;
type Direct = Extract<ActionResult, { readonly _tag: "Direct" }>;

export const callsOf = (reply: Reply): ReadonlyArray<CallPart> =>
  reply.content.filter((part): part is CallPart => part.type === "call");

const withReply = (
  messages: ReadonlyArray<Message>,
  seq: Seq,
  reply: Reply,
): ReadonlyArray<Message> => {
  const unseen = (message: Message) => message.role === "user" && message.seq > reply.seen;
  return [
    ...messages.filter((message) => !unseen(message)),
    {
      role: "assistant",
      seq,
      model: reply.model,
      parts: reply.content,
      ...(reply.native === undefined ? {} : { native: reply.native }),
    },
    ...messages.filter(unseen),
  ];
};

const withResult = (
  messages: ReadonlyArray<Message>,
  reply: Seq | undefined,
  result: Message,
): ReadonlyArray<Message> => {
  const asked = messages.findLastIndex(
    (message) => message.role === "assistant" && message.seq === reply,
  );
  if (asked === -1) return [...messages, result];
  let at = asked + 1;
  while (messages[at]?.role === "result") at++;
  return [...messages.slice(0, at), result, ...messages.slice(at)];
};

const textOf = (outcome: Outcome, action: Parameters<ResultText>[0], text: ResultText) =>
  outcome._tag === "Success"
    ? text(action, outcome.output)
    : Effect.succeed(`${outcome.code}: ${outcome.message}`);

const answered = (built: Built, seq: Seq, result: Direct, text: ResultText) =>
  Effect.map(textOf(result.outcome, built.reply?.calls.get(result.call), text), (body) => ({
    ...built,
    lastSeq: seq,
    stalls: 0,
    context: {
      ...built.context,
      messages: withResult(built.context.messages, built.reply?.seq, {
        role: "result",
        seq,
        call: result.call,
        failed: result.outcome._tag === "Failure",
        parts: [{ type: "text", text: body }],
      }),
    },
  }));

export const coreApply = (built: Built, entry: Entry, text: ResultText): Effect.Effect<Built> => {
  const lastSeq = entry.seq;
  switch (entry.kind) {
    case "input":
      return Effect.succeed({
        ...built,
        lastSeq,
        context: {
          ...built.context,
          messages: [
            ...built.context.messages,
            { role: "user", seq: entry.seq, parts: [{ type: "text", text: entry.data.text }] },
          ],
        },
      });
    case "run-start":
      return Effect.succeed({ ...built, lastSeq, stalls: 0 });
    case "model-result": {
      const result = entry.data;
      if (result._tag === "Error")
        return Effect.succeed({ ...built, lastSeq, stalls: built.stalls + 1 });
      return Effect.succeed({
        lastSeq,
        stalls: 0,
        reply: {
          seq: entry.seq,
          calls: new Map(callsOf(result).map((call) => [call.id, call.action])),
        },
        context: { ...built.context, messages: withReply(built.context.messages, lastSeq, result) },
      });
    }
    case "action-result":
      return entry.data._tag === "Direct"
        ? answered(built, lastSeq, entry.data, text)
        : Effect.succeed({ ...built, lastSeq, stalls: 0 });
    case "resume":
      return Effect.succeed({ ...built, lastSeq, stalls: built.stalls + 1 });
    case "run-end":
      return Effect.succeed({ ...built, lastSeq });
  }
};
