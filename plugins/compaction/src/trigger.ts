import { isForeign, type LoopEntry } from "@usepico/loop/api";
import type { Usage } from "@usepico/models/api";
import type { Seq } from "@usepico/transcript/api";
import { newestMarker } from "./entry.ts";

const threshold = 0.75;
const backOffStep = 0.1;

const sentTokens = ({ input, cacheRead, cacheWrite }: Usage) => input + cacheRead + cacheWrite;

export interface Trigger {
  readonly used: number;
  readonly reply: Seq;
}

export const triggerOf = (entries: ReadonlyArray<LoopEntry>): Trigger | undefined => {
  const marker = newestMarker(entries);
  for (let at = entries.length - 1; at >= 0; at--) {
    const entry = entries[at];
    if (entry === undefined || isForeign(entry) || entry.kind !== "model-result") continue;
    if (entry.data._tag !== "Reply") continue;
    return marker === undefined || entry.data.seen >= marker.seq
      ? { used: sentTokens(entry.data.usage), reply: entry.seq }
      : undefined;
  }
  return undefined;
};

export const compactsAbove = (contextWindow: number) => threshold * contextWindow;

export const dueForSummary = (
  used: number,
  contextWindow: number | null,
  failedAt: number | undefined,
) =>
  contextWindow !== null &&
  used > compactsAbove(contextWindow) &&
  (failedAt === undefined || used >= failedAt + backOffStep * contextWindow);
