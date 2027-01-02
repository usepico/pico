import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import type { Seq } from "@usepico/transcript/api";
import { holdingAttribute } from "../../places.ts";

const endWithin = 80;
const topWithin = 24;

// Whether the view is within 80 px of the end of the conversation, whose end is the scroller's scrollTop 0.
export const isAtEnd = (scroller: HTMLElement) => Math.abs(scroller.scrollTop) <= endWithin;

interface Reading {
  readonly count: number;
  readonly held: number | null;
  readonly atEnd: boolean;
  readonly topOf: (index: number) => number;
  readonly viewTop: number;
}

// The index of the row at the reading position: the held row, else the last row at the end, else the
// newest row that starts at or above 24 px below the top of the view, else the first.
const readingIndex = ({ count, held, atEnd, topOf, viewTop }: Reading): number | null => {
  if (held !== null) return held;
  if (count === 0) return null;
  if (atEnd) return count - 1;
  let low = 0;
  let high = count - 1;
  let found = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (topOf(middle) <= viewTop + topWithin) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
};

// The rows of the conversation by their data-seqs, whatever elements a RowList replacement draws, and
// not the rows inside another row, such as an opened steps row.
export const rowsOf = (scroller: HTMLElement) =>
  Array.from(scroller.querySelectorAll<HTMLElement>("[data-seqs]")).filter(
    (row) => row.parentElement?.closest("[data-seqs]") == null,
  );

export const seqOf = (row: HTMLElement): Seq | null => {
  const first = row.dataset["seqs"]?.split(" ")[0] ?? "";
  return first === "" ? null : (Number(first) as Seq);
};

const atOf = (scroller: HTMLElement): Seq | null => {
  const rows = rowsOf(scroller);
  const holding = scroller.getAttribute(holdingAttribute);
  const held = holding === null ? -1 : rows.findIndex((row) => seqOf(row) === Number(holding));
  const index = readingIndex({
    count: rows.length,
    held: held < 0 ? null : held,
    atEnd: isAtEnd(scroller),
    topOf: (at) => rows[at]?.getBoundingClientRect().top ?? 0,
    viewTop: scroller.getBoundingClientRect().top,
  });
  for (let at = index ?? -1; at >= 0; at--) {
    const seq = seqOf(rows[at] as HTMLElement);
    if (seq !== null) return seq;
  }
  return null;
};

// The seq at the reading position of the scroller that comes first in the section of the element, said
// again whenever it changes, at most once per frame.
export const WatchReading = Mount.makeStream(
  "pico/conversation-ui/WatchReading",
  {},
  (element: HTMLElement) =>
    Stream.callback<Seq | null>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const scroller = element.parentElement?.firstElementChild;
          if (!(scroller instanceof HTMLElement)) return () => {};
          let frame = 0;
          const look = () => {
            frame = 0;
            Queue.offerUnsafe(queue, atOf(scroller));
          };
          const soon = () => {
            if (frame === 0) frame = requestAnimationFrame(look);
          };
          const sizes = new ResizeObserver(soon);
          const changes = new MutationObserver(soon);
          sizes.observe(scroller);
          for (const child of scroller.children) sizes.observe(child);
          changes.observe(scroller, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: [holdingAttribute],
          });
          scroller.addEventListener("scroll", soon, { passive: true });
          look();
          return () => {
            if (frame !== 0) cancelAnimationFrame(frame);
            sizes.disconnect();
            changes.disconnect();
            scroller.removeEventListener("scroll", soon);
          };
        }),
        (stop) => Effect.sync(stop),
      ),
    ).pipe(Stream.changes),
);
