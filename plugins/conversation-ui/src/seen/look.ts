import type { Seq } from "@usepico/transcript/api";
import type { Mark } from "@usepico/unread/api";

export interface Look {
  readonly seen: boolean;
  readonly newest: Seq | null;
  readonly row: { readonly mark: Mark; readonly readThrough: Seq } | null;
  readonly sent: Seq | null;
  readonly column: boolean;
  readonly listed: number;
  readonly sentAfter: number;
}

// The seq to report to pico/unread/read, or null when a report would clear no mark or one is already
// sent. Only a failed or unread mark goes by looking, and only up to what the window holds.
const reportOf = ({ seen, column, newest, row, sent }: Look): Seq | null =>
  seen &&
  column &&
  newest !== null &&
  row !== null &&
  (row.mark === "failed" || row.mark === "unread") &&
  newest > row.readThrough &&
  (sent === null || newest > sent)
    ? newest
    : null;

// What the model changes by when the look changes by patch, and the seq to report for it, if any.
export const lookedAt = (look: Look, patch: Partial<Look>) => {
  const next = { ...look, ...patch };
  const through = reportOf(next);
  return {
    patch: through === null ? patch : { ...patch, sent: through, sentAfter: next.listed },
    through,
  };
};
