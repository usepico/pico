import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";

const slack = 40;

export type Scrolled =
  | { readonly _tag: "Away"; readonly first: number; readonly last: number }
  | { readonly _tag: "End" }
  | { readonly _tag: "Focused"; readonly seq: number };

const seqOf = (row: Element | null) => Number(row?.getAttribute("data-seq"));

// The row at the top of the log's box, found by its place.
const topRow = (log: HTMLElement) => {
  const rows = log.children;
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const row = rows[middle] as HTMLElement;
    if (row.offsetTop + row.offsetHeight <= log.scrollTop) low = middle + 1;
    else high = middle;
  }
  return rows[Math.min(low, rows.length - 1)] as HTMLElement | undefined;
};

// A log that follows (data-follow) stays at its newest line as lines come. One that does not stays on the line
// the user reads, whatever is added above or below it, and says when the user leaves the end of what it follows
// or comes back to it. Marked is the line the user points at on the timeline, which scrolls into the log's own
// box and leaves the page where it is.
export const LogScroll = Mount.makeStream(
  "pico/automation-ui/LogScroll",
  { args: { marked: Schema.NullOr(Schema.Int) } },
  (log: HTMLElement, first, changes) => {
    // The line to bring into view, and the one that was. The line may not be in the box yet when it is asked for,
    // so each change to the rows tries again.
    const marked = { want: first.marked, shown: null as number | null };
    // The row at the top of the box and how far under the top that is, from the last time the box moved. A box
    // that does not follow goes back to them when rows are added or removed.
    const held = { seq: "", offset: 0 };
    const remember = () => {
      const row = topRow(log);
      if (row === undefined) return;
      held.seq = row.getAttribute("data-seq") ?? "";
      held.offset = row.offsetTop - log.scrollTop;
    };
    const reveal = () => {
      if (marked.want === marked.shown) return;
      if (marked.want === null) {
        marked.shown = null;
        return;
      }
      const row = log.querySelector<HTMLElement>(`[data-seq="${marked.want}"]`);
      if (row === null) return;
      marked.shown = marked.want;
      if (
        row.offsetTop < log.scrollTop ||
        row.offsetTop + row.offsetHeight > log.scrollTop + log.clientHeight
      )
        log.scrollTop = row.offsetTop - log.clientHeight / 2;
      remember();
    };
    return Stream.merge(
      Stream.callback<Scrolled>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const follows = () => log.dataset["follow"] === "true";
            const atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < slack;
            // Whether the log was at its end when the user last scrolled.
            const was = { atEnd: true, following: follows() };
            // Whether the next scroll event is the box going back to its line, which is no wish to follow.
            const put = { back: false };
            const onScroll = () => {
              const back = put.back;
              put.back = false;
              was.atEnd = atEnd();
              remember();
              if (follows() && !atEnd())
                Queue.offerUnsafe(queue, {
                  _tag: "Away",
                  first: seqOf(log.firstElementChild),
                  last: seqOf(log.lastElementChild),
                });
              if (!follows() && atEnd() && !back) Queue.offerUnsafe(queue, { _tag: "End" });
            };
            const onFocus = () =>
              Queue.offerUnsafe(queue, { _tag: "Focused", seq: seqOf(topRow(log) ?? null) });
            const onRows = () => {
              if (follows()) {
                if (was.atEnd || !was.following) {
                  log.scrollTop = log.scrollHeight;
                  was.atEnd = true;
                }
              } else {
                const row = log.querySelector<HTMLElement>(`[data-seq="${held.seq}"]`);
                const top = row === null ? log.scrollTop : row.offsetTop - held.offset;
                if (Math.abs(top - log.scrollTop) >= 1) {
                  put.back = true;
                  log.scrollTop = top;
                }
              }
              was.following = follows();
              reveal();
            };
            if (follows()) log.scrollTop = log.scrollHeight;
            log.addEventListener("scroll", onScroll);
            log.addEventListener("focus", onFocus);
            const observer = new MutationObserver(onRows);
            observer.observe(log, {
              childList: true,
              attributes: true,
              attributeFilter: ["data-follow"],
            });
            return { onScroll, onFocus, observer };
          }),
          ({ onScroll, onFocus, observer }) =>
            Effect.sync(() => {
              observer.disconnect();
              log.removeEventListener("scroll", onScroll);
              log.removeEventListener("focus", onFocus);
            }),
        ),
      ),
      Stream.drain(
        changes.pipe(
          Stream.tap((args) =>
            Effect.sync(() => {
              marked.want = args.marked;
              reveal();
            }),
          ),
        ),
      ),
    );
  },
);
