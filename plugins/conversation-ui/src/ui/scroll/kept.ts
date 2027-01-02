import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Seq } from "@usepico/transcript/api";
import { TabPlace } from "@usepico/ui/client";
import { rowsOf, seqOf } from "./reading.ts";

// What the conversation keeps for its tab: the row with this type and key stood `offset` px above the top
// of the view, or the view followed the end of the conversation. `message` is the first seq of the nearest
// row at or before it that lists one. Several rows can list one seq, such as the texts around a tool call
// of one reply, and a plugin's row lists none, so the type and key tell which row.
const Kept = Schema.Union([
  Schema.Struct({ atEnd: Schema.Literal(true) }),
  Schema.Struct({
    atEnd: Schema.Literal(false),
    message: Seq,
    type: Schema.String,
    row: Schema.String,
    offset: Schema.Finite,
  }),
]);
export type Kept = typeof Kept.Type;
const decodeKept = Schema.decodeUnknownOption(Kept);

const following = 1;

// The place of the view now, or null while there is no row to name. The row is the first that reaches
// below the top of the view; its message is from the nearest row at or before it with a seq.
const placeOf = (scroller: HTMLElement): Kept | null => {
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
  const top = rows[Math.min(low, rows.length - 1)];
  if (top === undefined) return null;
  for (let at = Math.min(low, rows.length - 1); at >= 0; at--) {
    const message = seqOf(rows[at] as HTMLElement);
    if (message !== null)
      return {
        atEnd: false,
        message,
        type: top.dataset["type"] ?? "",
        row: top.dataset["key"] ?? "",
        offset: viewTop - top.getBoundingClientRect().top,
      };
  }
  return null;
};

// The last row whose first seq is at or below the seq, for a place whose row is gone: a rewound row lists
// nothing any more, and a row whose key changed, such as a message once it is sent, is found by its seq.
export const earlierRow = (scroller: HTMLElement, seq: number): HTMLElement | null =>
  rowsOf(scroller).findLast((row) => (seqOf(row) ?? Infinity) <= seq) ?? null;

// The top-level row with the type and key, if it is drawn.
export const rowNamed = (
  scroller: HTMLElement,
  { type, row: key }: { readonly type: string; readonly row: string },
): HTMLElement | null =>
  rowsOf(scroller).find((row) => row.dataset["type"] === type && row.dataset["key"] === key) ??
  null;

// Keeps the place of the view in the tab's TabPlace, at once when the view scrolls and once per frame after
// its boxes change size, but not while `frozen`, not without size, not detached, and not before a row can
// be named. A page that unloads keeps the place at once too: a wheel just before it may still have a scroll
// on its way. While the view glides to the latest, its place is the end. `last` is what was kept or read.
export const keeping = (scroller: HTMLElement, frozen: () => boolean, gliding: () => boolean) =>
  Effect.gen(function* () {
    const place = yield* TabPlace;
    const run = Effect.runSyncWith(yield* Effect.context<never>());
    let last: Kept = Option.getOrElse(decodeKept(yield* place.last), () => ({ atEnd: true }));
    let frame = 0;
    const look = () => {
      if (frozen() || !scroller.isConnected || scroller.getBoundingClientRect().height === 0)
        return;
      const now = gliding() ? ({ atEnd: true } as const) : placeOf(scroller);
      if (now === null || JSON.stringify(now) === JSON.stringify(last)) return;
      last = now;
      run(place.keep(now));
    };
    const soon = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        look();
      });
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
        scroller.addEventListener("scroll", look, { passive: true });
        addEventListener("beforeunload", look);
      }),
      () =>
        Effect.sync(() => {
          cancelAnimationFrame(frame);
          sizes.disconnect();
          children.disconnect();
          scroller.removeEventListener("scroll", look);
          removeEventListener("beforeunload", look);
        }),
    );
    return { last: () => last };
  });
