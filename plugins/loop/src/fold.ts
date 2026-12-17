import type { Message, ModelRef, ReplyPart, ToolCallId } from "@usepico/models/api";
import type { Seq } from "@usepico/transcript/api";
import { isForeign, type LoopEntry, type ModelResult } from "./entry.ts";

export type CallPart = Extract<ReplyPart, { readonly type: "call" }>;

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
  readonly newestInput: Seq | undefined;
  readonly run: OpenRun | undefined;
}

export const nothingFolded: Folded = {
  last: null,
  model: undefined,
  newestInput: undefined,
  run: undefined,
};

export const callsOf = (parts: ReadonlyArray<Message["parts"][number]>): ReadonlyArray<CallPart> =>
  parts.filter((part): part is CallPart => part.type === "call");

const inRun = (folded: Folded, step: (run: OpenRun) => OpenRun): Folded =>
  folded.run === undefined ? folded : { ...folded, run: step(folded.run) };

const withoutFirst = (calls: ReadonlyArray<CallPart>, call: ToolCallId) => {
  const first = calls.findIndex(({ id }) => id === call);
  return calls.filter((_, at) => at !== first);
};

export const fold = (folded: Folded, entry: LoopEntry): Folded => {
  const at = { ...folded, last: entry.seq };
  if (isForeign(entry)) return at;
  switch (entry.kind) {
    case "model":
      return { ...at, model: entry.data.model };
    case "input":
      return { ...at, newestInput: entry.seq };
    case "run-start":
      return {
        ...at,
        run: { start: entry.seq, stalls: 0, result: undefined, resumed: false, unanswered: [] },
      };
    case "model-result":
      return inRun(at, (run) => ({
        ...run,
        stalls: entry.data._tag === "Reply" ? 0 : run.stalls + 1,
        result: entry.data,
        resumed: false,
        unanswered: entry.data._tag === "Reply" ? callsOf(entry.data.content) : run.unanswered,
      }));
    case "tool-result":
      return inRun(at, (run) => ({
        ...run,
        unanswered: withoutFirst(run.unanswered, entry.data.call),
      }));
    case "resume":
      return inRun(at, (run) => ({
        ...run,
        stalls: run.stalls + 1,
        resumed: true,
        unanswered: [],
      }));
    case "run-end":
      return { ...at, run: undefined };
    case "archive":
      return at;
  }
};

export const hasWaitingInput = (folded: Folded, run: OpenRun): boolean =>
  folded.newestInput !== undefined && folded.newestInput > (run.result?.seen ?? run.start);
