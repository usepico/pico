import * as Schema from "effect/Schema";
import { isForeign, type LoopEntry } from "@usepico/loop/api";
import { Usage } from "@usepico/models/api";
import { Seq } from "@usepico/transcript/api";

export const compactionKind = "compaction";

export const Compaction = Schema.Struct({ upTo: Seq, summary: Schema.String, usage: Usage });
export type Compaction = typeof Compaction.Type;

export const isCompaction = Schema.is(Compaction);

export interface Marker {
  readonly seq: Seq;
  readonly compaction: Compaction;
}

export const newestMarker = (entries: ReadonlyArray<LoopEntry>): Marker | undefined => {
  for (let at = entries.length - 1; at >= 0; at--) {
    const entry = entries[at];
    if (
      entry !== undefined &&
      isForeign(entry) &&
      entry.kind === compactionKind &&
      isCompaction(entry.data)
    )
      return { seq: entry.seq, compaction: entry.data };
  }
  return undefined;
};
