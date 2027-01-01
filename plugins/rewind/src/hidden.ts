import * as Schema from "effect/Schema";
import { Seq } from "@usepico/transcript/api";

export const markerKind = "rewind";

const Marker = Schema.Struct({ after: Seq });
const isMarker = Schema.is(Marker);

export const marker = (after: Seq) => ({ kind: markerKind, data: { after } }) as const;

interface Range {
  readonly from: Seq;
  readonly to: number;
}

interface Read {
  readonly seq: Seq;
  readonly kind: string;
  readonly data: unknown;
}

export const rangesOf = (entries: ReadonlyArray<Read>, end?: Seq): ReadonlyArray<Range> => {
  const ranges: Array<Range> = end === undefined ? [] : [{ from: Seq.make(end + 1), to: Infinity }];
  let at = end ?? Infinity;
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry === undefined || entry.kind !== markerKind || !isMarker(entry.data)) continue;
    if (entry.seq > at) continue;
    ranges.push({ from: Seq.make(entry.data.after + 1), to: entry.seq });
    at = entry.data.after;
  }
  return ranges;
};

const hides = (ranges: ReadonlyArray<Range>, seq: number) =>
  ranges.some(({ from, to }) => from <= seq && seq < to);

export const hiddenFrom = (ranges: ReadonlyArray<Range>, seq: number): Seq | undefined =>
  ranges.find(({ from, to }) => from <= seq && seq < to)?.from;

const Notice = Schema.Struct({ notice: Schema.Literal(true), start: Seq });
const isNotice = Schema.is(Notice);

export type Visibility = "hidden" | "shown" | "start-taken-back";

export const visibilityOf = (
  ranges: ReadonlyArray<Range>,
  { seq, kind, data }: Read,
): Visibility => {
  const entryHidden = hides(ranges, seq);
  if (kind !== "input" || !isNotice(data)) return entryHidden ? "hidden" : "shown";
  const startHidden = hides(ranges, data.start);
  if (entryHidden) return startHidden ? "hidden" : "shown";
  return startHidden ? "start-taken-back" : "shown";
};
