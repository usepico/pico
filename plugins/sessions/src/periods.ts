import type { EndState } from "@usepico/jobs/api";
import type { RunEnd } from "@usepico/loop/api";
import type { Seq } from "@usepico/transcript/api";

export type Mark =
  | { readonly seq: Seq; readonly kind: "run-start" }
  | { readonly seq: Seq; readonly kind: "run-end"; readonly end: RunEnd }
  | { readonly seq: Seq; readonly kind: "reply"; readonly text: string };

export interface Run {
  readonly end: RunEnd;
  readonly reply: string | undefined;
}

export interface Period {
  readonly runs: ReadonlyArray<Run>;
  readonly end: RunEnd;
  readonly settled: Seq;
  readonly began: Seq;
}

export interface Periods {
  readonly closed: ReadonlyArray<Period>;
  readonly open: { readonly began: Seq } | undefined;
}

// pico/loop writes a run-end and the next run-start in one write when an input waited, so that
// run-end leaves the child busy.
export const periods = (marks: ReadonlyArray<Mark>): Periods => {
  const closed: Array<Period> = [];
  let runs: Array<Run> = [];
  let reply: string | undefined;
  let open: { readonly began: Seq } | undefined;
  let began: Seq | undefined;
  marks.forEach((mark, at) => {
    switch (mark.kind) {
      case "run-start":
        began ??= mark.seq;
        open = { began };
        reply = undefined;
        return;
      case "reply":
        reply = mark.text;
        return;
      case "run-end": {
        runs.push({ end: mark.end, reply });
        open = undefined;
        const next = marks[at + 1];
        if (next?.kind === "run-start" && next.seq === mark.seq + 1) return;
        closed.push({ runs, end: mark.end, settled: mark.seq, began: began ?? mark.seq });
        runs = [];
        began = undefined;
      }
    }
  });
  return { closed, open };
};

export const endStateOf = (end: RunEnd): EndState => {
  switch (end._tag) {
    case "Done":
    case "WaitingForUser":
      return "done";
    case "Failed":
      return "failed";
    case "Interrupted":
      return "cancelled";
  }
};
