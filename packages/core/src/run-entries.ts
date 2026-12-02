import type { CallId, Entry, Seq } from "@pico/plugin-api";
import { callsOf } from "./core-apply.ts";

export const unansweredCalls = (entries: ReadonlyArray<Entry>): ReadonlyArray<CallId> => {
  const at = entries.findLastIndex(
    (entry) => entry.kind === "model-result" && entry.data._tag === "Reply",
  );
  const reply = entries[at];
  if (reply?.kind !== "model-result" || reply.data._tag !== "Reply") return [];
  const answered = new Set(
    entries
      .slice(at + 1)
      .flatMap((entry) =>
        entry.kind === "action-result" && entry.data._tag === "Direct" ? [entry.data.call] : [],
      ),
  );
  return callsOf(reply.data)
    .map((call) => call.id)
    .filter((call) => !answered.has(call));
};

export const hasWaitingInput = (runStart: Seq, entries: ReadonlyArray<Entry>): boolean => {
  const result = entries.findLast((entry) => entry.kind === "model-result");
  const seen = result?.kind === "model-result" ? result.data.seen : runStart;
  return entries.some(
    (entry, at) =>
      entry.kind === "input" &&
      entry.seq > runStart &&
      entry.seq > seen &&
      !entries
        .slice(at + 1)
        .some((later) => later.kind === "run-end" && later.data._tag === "Interrupted"),
  );
};
