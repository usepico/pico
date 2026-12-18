import { isForeign, type LoopEntry } from "@usepico/loop/api";
import type { Usage } from "@usepico/models/api";
import { newestMarker } from "./entry.ts";

const threshold = 0.75;
const backOffStep = 0.1;

// pi-ai reports input without the cached tokens for every provider, with cacheRead and
// cacheWrite beside it, so the three add up to the tokens the request sent.
export const sentTokens = ({ input, cacheRead, cacheWrite }: Usage) =>
  input + cacheRead + cacheWrite;

// The newest reply counts only when its request held the newest compaction: a reply to a request
// sent before it measures the history the compaction replaced.
export const usedTokens = (entries: ReadonlyArray<LoopEntry>): number | undefined => {
  const marker = newestMarker(entries);
  for (let at = entries.length - 1; at >= 0; at--) {
    const entry = entries[at];
    if (entry === undefined || isForeign(entry) || entry.kind !== "model-result") continue;
    if (entry.data._tag !== "Reply") continue;
    return marker === undefined || entry.data.seen >= marker.seq
      ? sentTokens(entry.data.usage)
      : undefined;
  }
  return undefined;
};

// failedAt is the count that started the newest failed summary of the session, if one failed.
export const dueForSummary = (
  used: number,
  contextWindow: number | null,
  failedAt: number | undefined,
) =>
  contextWindow !== null &&
  used > threshold * contextWindow &&
  (failedAt === undefined || used >= failedAt + backOffStep * contextWindow);
