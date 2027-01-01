import * as Schema from "effect/Schema";
import { Seq } from "@usepico/transcript/api";

export const markerKind = "rewind";

const Marker = Schema.Struct({ input: Seq });
const isMarker = Schema.is(Marker);

export const marker = (input: Seq) => ({ kind: markerKind, data: { input } }) as const;

interface Range {
  readonly from: Seq;
  readonly to: Seq;
}

interface Read {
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

export const hiddenFrom = (ranges: ReadonlyArray<Range>, seq: Seq): Seq | undefined =>
  ranges.reduce<Seq | undefined>(
    (lowest, range) =>
      hides([range], seq) && (lowest === undefined || range.from < lowest) ? range.from : lowest,
    undefined,
  );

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
