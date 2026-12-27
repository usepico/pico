import type { Line } from "@usepico/automation/api";

// A long log is drawn from its newest lines, and the user asks for the earlier ones, so that a page answers a
// key press at once however many lines the log has.
const drawnFirst = 300;
export const drawnMore = 500;

export const stepLines = (lines: ReadonlyArray<Line>, step: string | null) =>
  step === null ? lines : lines.filter((line) => line.step === step);

// The index of the first line from which the log is drawn: the newest drawnFirst lines, or from the line with
// this seq on.
export const startOf = (lines: ReadonlyArray<Line>, from: number | null) => {
  if (from === null) return Math.max(0, lines.length - drawnFirst);
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((lines[middle]?.seq ?? 0) < from) low = middle + 1;
    else high = middle;
  }
  return low;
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
