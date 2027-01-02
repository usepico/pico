import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Seq } from "@usepico/transcript/api";
import { TabPlace } from "@usepico/ui/client";
import { rowsOf, seqOf } from "./reading.ts";

// What the conversation keeps for its tab: the row that holds seq `message` stood `offset` px above the top
// of the view, or the view followed the end of the conversation.
const Kept = Schema.Union([
  Schema.Struct({ atEnd: Schema.Literal(true) }),
  Schema.Struct({ atEnd: Schema.Literal(false), message: Seq, offset: Schema.Finite }),
]);
export type Kept = typeof Kept.Type;
const decodeKept = Schema.decodeUnknownOption(Kept);

const following = 1;

// The place of the view now, or null while there is no row to name. The row is the first that reaches
// below the top of the view, or the nearest row before it with a seq.
export const placeOf = (scroller: HTMLElement): Kept | null => {
  if (scroller.querySelector("[data-seqs]") === null) return null;
  if (Math.abs(scroller.scrollTop) <= following) return { atEnd: true };
  const rows = rowsOf(scroller);
  const viewTop = scroller.getBoundingClientRect().top;
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const half = (low + high) >> 1;
    if ((rows[half]?.getBoundingClientRect().bottom ?? Infinity) > viewTop) high = half;
    else low = half + 1;
  }
  for (let at = Math.min(low, rows.length - 1); at >= 0; at--) {
    const row = rows[at] as HTMLElement;
    const message = seqOf(row);
    if (message !== null)
      return { atEnd: false, message, offset: viewTop - row.getBoundingClientRect().top };
  }
  return null;
};

// The nearest row before the seq that a view still shows, for a place whose row is gone.
export const earlierRow = (scroller: HTMLElement, seq: number): HTMLElement | null =>
  rowsOf(scroller).findLast((row) => (seqOf(row) ?? Infinity) < seq) ?? null;

// The top-level row that lists the seq.
export const listingRow = (scroller: HTMLElement, seq: number): HTMLElement | null =>
  rowsOf(scroller).find((row) => row.dataset["seqs"]?.split(" ").includes(String(seq))) ?? null;

export interface Keeping {
  readonly last: () => Kept;
  readonly soon: () => void;
}

// Keeps the place of the view in the tab's TabPlace, once per frame after the view scrolls or its boxes
// change size, but not while `frozen`, not without size, not detached, and not before a row can be named.
// A page that unloads keeps the place at once, before the store writes what it holds as the page goes.
// While the view glides to the latest, its place is the end. `last` is what was kept or read.
export const keeping = (scroller: HTMLElement, frozen: () => boolean, gliding: () => boolean) =>
  Effect.gen(function* () {
    const place = yield* TabPlace;
    const run = Effect.runSyncWith(yield* Effect.context<never>());
    let last: Kept = Option.getOrElse(decodeKept(yield* place.last), () => ({ atEnd: true }));
    let frame = 0;
    const look = () => {
      frame = 0;
      if (frozen() || !scroller.isConnected || scroller.getBoundingClientRect().height === 0)
        return;
      const now = gliding() ? ({ atEnd: true } as const) : placeOf(scroller);
      if (now === null || JSON.stringify(now) === JSON.stringify(last)) return;
      last = now;
      run(place.keep(now));
    };
    const soon = () => {
      frame ||= requestAnimationFrame(look);
    };
    const sizes = new ResizeObserver(soon);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(scroller);
      if (scroller.firstElementChild !== null) sizes.observe(scroller.firstElementChild);
    };
    const children = new MutationObserver(watch);
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        watch();
        children.observe(scroller, { childList: true });
        scroller.addEventListener("scroll", soon, { passive: true });
        addEventListener("beforeunload", look);
      }),
      () =>
        Effect.sync(() => {
          cancelAnimationFrame(frame);
          sizes.disconnect();
          children.disconnect();
          scroller.removeEventListener("scroll", soon);
          removeEventListener("beforeunload", look);
        }),
    );
    return { last: () => last, soon } satisfies Keeping;
  });
