import type { Message, Reply, ReplyPart, Usage } from "@usepico/models/api";

type CallPart = Extract<ReplyPart, { readonly type: "call" }>;

export const summarizeText = [
  "Write a summary of the conversation above for another model, which will continue the work from your summary alone: the messages above will be replaced by it. Tools are not available here, so answer in text.",
  "",
  "Use these sections, and leave out a section that would be empty:",
  "",
  "## Goal",
  "What the user wants. List each goal and request when there are several, in the user's words where they matter.",
  "",
  "## Constraints and preferences",
  "Requirements and preferences the user stated.",
  "",
  "## Progress",
  "What is done, what is in progress, and what is blocked.",
  "",
  "## Decisions",
  "Each decision made, and why.",
  "",
  "## Changes",
  "Files and other things created, changed or deleted, such as branches, commits and settings.",
  "",
  "## Current state",
  "Where the work stands: the step in progress, its latest result, and the next step.",
  "",
  "## Critical context",
  "Anything else the work cannot continue without, such as commands, their output, and references.",
  "",
  "Keep exact file paths, function names, commands and error messages. When the conversation ends with a question or request the user has not answered yet, quote it word for word. Write only the summary.",
].join("\n");

export const summaryText = (summary: string) =>
  [
    "The conversation before this point is summarized below, and its messages are no longer shown. Continue from where it left off, building on the work it records.",
    "",
    "<summary>",
    summary,
    "</summary>",
  ].join("\n");

export const refusalText =
  "Tools are not available while you write the summary, so this call did not run. Write the summary in text from the conversation above.";

export const userMessage = (text: string): Message => ({
  role: "user",
  parts: [{ type: "text", text }],
});

export const callsOf = (reply: Reply): ReadonlyArray<CallPart> =>
  reply.content.filter((part): part is CallPart => part.type === "call");

export const refused = (reply: Reply): ReadonlyArray<Message> => [
  {
    role: "assistant",
    model: reply.model,
    parts: reply.content,
    ...(reply.native === undefined ? {} : { native: reply.native }),
  },
  ...callsOf(reply).map(({ id }): Message => ({
    role: "result",
    call: id,
    failed: true,
    parts: [{ type: "text", text: refusalText }],
  })),
];

export const textOf = (reply: Reply) =>
  reply.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

export const added = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
});
