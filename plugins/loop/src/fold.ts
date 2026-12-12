import type { Message, ModelRef } from "@pico/plugin-models-next/api";
import type { Seq } from "@pico/plugin-transcript/api";
import type { LoopEntry, ModelResult } from "./entry.ts";

interface Said {
  readonly seq: Seq;
  readonly message: Message;
}

export interface OpenRun {
  readonly start: Seq;
  readonly stalls: number;
  readonly result: ModelResult | undefined;
  readonly resumed: boolean;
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

const inRun = (folded: Folded, step: (run: OpenRun) => OpenRun): Folded =>
  folded.run === undefined ? folded : { ...folded, run: step(folded.run) };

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
            message: { role: "user", parts: [{ type: "text", text: entry.data.text }] },
          },
        ],
      };
    case "run-start":
      return { ...at, run: { start: entry.seq, stalls: 0, result: undefined, resumed: false } };
    case "model-result":
      return inRun({ ...at, said: withReply(at.said, entry.seq, entry.data) }, (run) => ({
        ...run,
        stalls: entry.data._tag === "Reply" ? 0 : run.stalls + 1,
        result: entry.data,
        resumed: false,
      }));
    case "resume":
      return inRun(at, (run) => ({ ...run, stalls: run.stalls + 1, resumed: true }));
    case "run-end":
      return { ...at, run: undefined };
  }
};

export const messagesOf = (folded: Folded): ReadonlyArray<Message> =>
  folded.said.map(({ message }) => message);

export const hasWaitingInput = (folded: Folded, run: OpenRun): boolean =>
  folded.newestInput !== undefined && folded.newestInput > (run.result?.seen ?? run.start);
