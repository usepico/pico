import type { Line } from "@usepico/automation/api";

// A long log is drawn in a stretch of at most a few hundred lines, so that a page answers a key press at once
// however many lines the log has. The stretch is either the newest lines, which follows the log as it grows, or
// an anchor: the lines from one seq to another, which new lines never change.
const drawnFirst = 300;
export const drawnMore = 500;
// More lines than this are never drawn at once: what is added at one end is taken from the other.
const drawnMost = 2000;
const before = 100;
const after = 199;

export interface Anchor {
  readonly first: number;
  readonly last: number;
}

export interface Drawn {
  readonly start: number;
  readonly end: number;
}

export const stepLines = (lines: ReadonlyArray<Line>, step: string | null) =>
  step === null ? lines : lines.filter((line) => line.step === step);

// The index of the first line with this seq or a later one.
const indexOfSeq = (lines: ReadonlyArray<Line>, seq: number) => {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((lines[middle]?.seq ?? 0) < seq) low = middle + 1;
    else high = middle;
  }
  return low;
};

// The lines from index start up to index end that are drawn.
export const drawnOf = (lines: ReadonlyArray<Line>, anchor: Anchor | null): Drawn =>
  anchor === null
    ? { start: Math.max(0, lines.length - drawnFirst), end: lines.length }
    : { start: indexOfSeq(lines, anchor.first), end: indexOfSeq(lines, anchor.last + 1) };

// A stretch around a line.
export const anchorAround = (lines: ReadonlyArray<Line>, nth: number): Anchor | null => {
  const first = lines[Math.max(0, nth - before)];
  const last = lines[Math.min(lines.length - 1, nth + after)];
  return first === undefined || last === undefined ? null : { first: first.seq, last: last.seq };
};

export const isDrawn = ({ start, end }: Drawn, nth: number) => nth >= start && nth < end;

// The anchor that adds up to drawnMore earlier lines to what is drawn, and drops the newest of what would
// pass drawnMost.
export const earlier = (lines: ReadonlyArray<Line>, anchor: Anchor | null): Anchor | null => {
  const { start, end } = drawnOf(lines, anchor);
  const from = Math.max(0, start - drawnMore);
  const first = lines[from];
  const last = lines[Math.min(end, from + drawnMost) - 1];
  return first === undefined || last === undefined ? anchor : { first: first.seq, last: last.seq };
};

// The anchor that adds up to drawnMore newer lines, and drops the oldest of what would pass drawnMost.
export const newer = (lines: ReadonlyArray<Line>, anchor: Anchor | null): Anchor | null => {
  const { start, end } = drawnOf(lines, anchor);
  const to = Math.min(lines.length, end + drawnMore);
  const first = lines[Math.max(start, to - drawnMost)];
  const last = lines[to - 1];
  return first === undefined || last === undefined ? anchor : { first: first.seq, last: last.seq };
};

// The newest line logged at this time or before it, as an index, or -1 when none was.
export const indexAt = (lines: ReadonlyArray<Line>, time: number) => {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((lines[middle]?.at ?? 0) <= time) low = middle + 1;
    else high = middle;
  }
  return low - 1;
};

// The index of the line a cursor marks: the line it points at, else the last one logged by its time.
export const markedIndex = (
  lines: ReadonlyArray<Line>,
  cursor: { readonly time: number; readonly seq: number | null } | null,
) => {
  if (cursor === null) return -1;
  if (cursor.seq === null) return indexAt(lines, cursor.time);
  const nth = indexOfSeq(lines, cursor.seq);
  return lines[nth]?.seq === cursor.seq ? nth : indexAt(lines, cursor.time);
};
