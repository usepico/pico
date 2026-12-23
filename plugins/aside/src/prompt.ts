import {
  assistantMessage,
  callsOf,
  type Message,
  type ModelRef,
  type Reply,
} from "@usepico/models/api";
import type { Asked } from "./entry.ts";

export const askText = (question: string) =>
  [
    "This is an aside: the user asks a side question about the conversation above. That conversation carries on by itself without this question or your answer, so answer only the question, from what the conversation above already holds. Tools are not available in an aside: when the answer needs one, say what you would check.",
    "",
    "The question:",
    question,
  ].join("\n");

export const refusalText =
  "Tools are not available in an aside, so this call did not run. Answer in text from the conversation above.";

export const shareText = (note: string | undefined) =>
  [
    "Write a message to the agent working in the main conversation above. Tell it what from this aside matters for its work: decisions, corrections, facts. Write to that agent directly, and leave out what does not change its work. Your reply goes to that agent as written. Tools are not available in an aside.",
    ...(note === undefined ? [] : ["", `The user wants this stressed: ${note}`]),
  ].join("\n");

export const userMessage = (text: string): Message => ({
  role: "user",
  parts: [{ type: "text", text }],
});

export const exchangeMessages = (
  model: ModelRef,
  exchanges: ReadonlyArray<Asked>,
): ReadonlyArray<Message> =>
  exchanges.flatMap(({ question, answer }): ReadonlyArray<Message> => [
    userMessage(askText(question)),
    { role: "assistant", model, parts: [{ type: "text", text: answer }] },
  ]);

export const refused = (reply: Reply): ReadonlyArray<Message> => [
  assistantMessage(reply),
  ...callsOf(reply.content).map(({ id }): Message => ({
    role: "result",
    call: id,
    failed: true,
    parts: [{ type: "text", text: refusalText }],
  })),
];
