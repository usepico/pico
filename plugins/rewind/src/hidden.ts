import * as Schema from "effect/Schema";
import { isForeign, type LoopEntry } from "@usepico/loop/api";
import { Seq } from "@usepico/transcript/api";

export const markerKind = "rewind";

const Marker = Schema.Struct({ input: Seq });
const isMarker = Schema.is(Marker);

export const marker = (input: Seq) => ({ kind: markerKind, data: { input } }) as const;

interface Range {
  readonly from: Seq;
  readonly to: Seq;
}

export interface Read {
  readonly seq: Seq;
  readonly kind: string;
  readonly data: unknown;
}

export const rangesOf = (entries: ReadonlyArray<Read>): ReadonlyArray<Range> =>
  entries.flatMap(({ seq, kind, data }) =>
    kind === markerKind && isMarker(data) ? [{ from: data.input, to: seq }] : [],
  );

export const hides = (ranges: ReadonlyArray<Range>, seq: Seq) =>
  ranges.some(({ from, to }) => from <= seq && seq < to);

export const shown = (entries: ReadonlyArray<LoopEntry>): ReadonlyArray<LoopEntry> => {
  const ranges = rangesOf(entries);
  return entries.filter((entry) => isForeign(entry) || !hides(ranges, entry.seq));
};
