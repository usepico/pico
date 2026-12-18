import type { PluginName } from "@usepico/kernel-api";
import { isForeign, type LoopEntry } from "@usepico/loop/api";
import { newestMarker } from "./entry.ts";
import { summaryText } from "./prompt.ts";

type InputEntry = Extract<LoopEntry, { readonly kind: "input" }>;

const isInput = (entry: LoopEntry): entry is InputEntry =>
  !isForeign(entry) && entry.kind === "input";

// Run-start, run-end and resume entries stay: messagesOf answers a call the run left without a
// result only while it holds the run's start.
const said = (entry: LoopEntry) =>
  !isForeign(entry) &&
  (entry.kind === "input" || entry.kind === "model-result" || entry.kind === "tool-result");

export const collapsed = (
  entries: ReadonlyArray<LoopEntry>,
  from: PluginName,
): ReadonlyArray<LoopEntry> => {
  const marker = newestMarker(entries);
  if (marker === undefined) return entries;
  const { upTo, summary } = marker.compaction;
  const carrier = entries.find((entry) => isInput(entry) && entry.seq <= upTo);
  if (carrier === undefined) return entries;
  return entries.flatMap((entry): ReadonlyArray<LoopEntry> => {
    if (entry === carrier && isInput(entry))
      return [{ ...entry, data: { from, text: summaryText(summary) } }];
    return said(entry) && entry.seq <= upTo ? [] : [entry];
  });
};
