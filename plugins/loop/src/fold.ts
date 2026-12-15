import type { Message, ModelRef, ReplyPart, ToolCallId } from "@pico/plugin-models/api";
import type { Seq } from "@pico/plugin-transcript/api";
import type { Input, LoopEntry, ModelResult } from "./entry.ts";

export type CallPart = Extract<ReplyPart, { readonly type: "call" }>;

interface Said {
  readonly seq: Seq;
  readonly message: Message;
}

export interface OpenRun {
  readonly start: Seq;
  readonly stalls: number;
  readonly result: ModelResult | undefined;
  readonly resumed: boolean;
  readonly unanswered: ReadonlyArray<CallPart>;
}

export interface Folded {
  readonly last: Seq | null;
  readonly model: ModelRef | undefined;
  readonly said: ReadonlyArray<Said>;
  readonly newestInput: Seq | undefined;
  readonly run: OpenRun | undefined;
}

export const nothingFolded: Folded = {
  last: null,
  model: undefined,
  said: [],
  newestInput: undefined,
  run: undefined,
};

const spoken = ({ from, text, notice }: typeof Input.Type) =>
  notice ? `[from ${from}]\n${text}` : text;

const callsOf = (parts: ReadonlyArray<Message["parts"][number]>): ReadonlyArray<CallPart> =>
  parts.filter((part): part is CallPart => part.type === "call");

const withReply = (
  said: ReadonlyArray<Said>,
  seq: Seq,
  result: ModelResult,
): ReadonlyArray<Said> => {
  if (result._tag === "Error") return said;
  const unseen = ({ seq, message }: Said) => message.role === "user" && seq > result.seen;
  const reply: Message = {
    role: "assistant",
    model: result.model,
    parts: result.content,
    ...(result.native === undefined ? {} : { native: result.native }),
  };
  return [...said.filter((each) => !unseen(each)), { seq, message: reply }, ...said.filter(unseen)];
};

const calls = ({ message }: Said, call: ToolCallId) =>
  message.role === "assistant" && callsOf(message.parts).some(({ id }) => id === call);

// A result goes after its call's reply and that reply's earlier results, so inputs that arrived
// during the run stay after them.
const withResult = (
  said: ReadonlyArray<Said>,
  seq: Seq,
  result: { readonly call: ToolCallId; readonly failed: boolean; readonly text: string },
): ReadonlyArray<Said> => {
  let at = said.findLastIndex((each) => calls(each, result.call)) + 1;
  while (said[at]?.message.role === "result") at++;
  const message: Message = {
    role: "result",
    call: result.call,
    failed: result.failed,
    parts: [{ type: "text", text: result.text }],
  };
  return [...said.slice(0, at), { seq, message }, ...said.slice(at)];
};

// Calls left without a tool-result are answered in the request only, so the model reads why.
const interrupted = (folded: Folded, seq: Seq, text: string): ReadonlyArray<Said> =>
  (folded.run?.unanswered ?? []).reduce(
    (said, { id }) => withResult(said, seq, { call: id, failed: true, text }),
    folded.said,
  );

const inRun = (folded: Folded, step: (run: OpenRun) => OpenRun): Folded =>
  folded.run === undefined ? folded : { ...folded, run: step(folded.run) };

const withoutFirst = (calls: ReadonlyArray<CallPart>, call: ToolCallId) => {
  const first = calls.findIndex(({ id }) => id === call);
  return calls.filter((_, at) => at !== first);
};

export const fold = (folded: Folded, entry: LoopEntry): Folded => {
  const at = { ...folded, last: entry.seq };
  switch (entry.kind) {
    case "model":
      return { ...at, model: entry.data.model };
    case "input":
      return {
        ...at,
        newestInput: entry.seq,
        said: [
          ...at.said,
          {
            seq: entry.seq,
            message: { role: "user", parts: [{ type: "text", text: spoken(entry.data) }] },
          },
        ],
      };
    case "run-start":
      return {
        ...at,
        run: { start: entry.seq, stalls: 0, result: undefined, resumed: false, unanswered: [] },
      };
    case "model-result":
      return inRun({ ...at, said: withReply(at.said, entry.seq, entry.data) }, (run) => ({
        ...run,
        stalls: entry.data._tag === "Reply" ? 0 : run.stalls + 1,
        result: entry.data,
        resumed: false,
        unanswered: entry.data._tag === "Reply" ? callsOf(entry.data.content) : run.unanswered,
      }));
    case "tool-result":
      return inRun({ ...at, said: withResult(at.said, entry.seq, entry.data) }, (run) => ({
        ...run,
        unanswered: withoutFirst(run.unanswered, entry.data.call),
      }));
    case "resume":
      return inRun(
        { ...at, said: interrupted(at, entry.seq, "interrupted: pico restarted while this ran") },
        (run) => ({ ...run, stalls: run.stalls + 1, resumed: true, unanswered: [] }),
      );
    case "run-end":
      return {
        ...at,
        said: interrupted(at, entry.seq, "interrupted: the run ended"),
        run: undefined,
      };
  }
};

export const messagesOf = (folded: Folded): ReadonlyArray<Message> =>
  folded.said.map(({ message }) => message);

export const hasWaitingInput = (folded: Folded, run: OpenRun): boolean =>
  folded.newestInput !== undefined && folded.newestInput > (run.result?.seen ?? run.start);
