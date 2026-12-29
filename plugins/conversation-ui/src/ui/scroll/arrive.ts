import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Arrivals } from "@usepico/ui/client";
import { Place } from "../../api.ts";
import { droppedAfter, markedFor, outcomeOf, scrollToShow, waitsFor } from "./arrival.ts";

const boxOf = (element: Element) => {
  const { top, height } = element.getBoundingClientRect();
  return { top, height };
};

// Takes the places that opens name for this conversation, one at a time, and brings the row that holds the
// seq into view: in the middle, or at its top when it is taller than the view. The row is marked for
// 2.2 s, and stays where it was put, also when content above or below it finishes drawing, until the
// person scrolls or types, or another place comes. A row that does not show yet is waited for, for ten
// seconds at most, and not once the entries that hold its seq are all there without it.
export const arrive = (
  scroller: HTMLElement,
  changes: Stream.Stream<{ readonly newest: number | null }>,
) =>
  Effect.gen(function* () {
    const arrivals = yield* Arrivals;
    let newest: number | null = null;
    let wanted: { readonly seq: number; readonly smooth: boolean; readonly id: number } | null =
      null;
    let asked = 0;
    let held: HTMLElement | null = null;
    let timers: Array<ReturnType<typeof setTimeout>> = [];
    let doubting: ReturnType<typeof setTimeout> | null = null;

    const rowOf = (seq: number) => scroller.querySelector<HTMLElement>(`[data-seqs~="${seq}"]`);
    const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    const stand = (row: HTMLElement, smooth: boolean) => {
      const delta = scrollToShow(boxOf(row), boxOf(scroller));
      if (Math.abs(delta) >= 1)
        scroller.scrollBy({ top: delta, behavior: smooth && !reduced() ? "smooth" : "instant" });
    };
    const mark = (row: HTMLElement) => {
      row.removeAttribute("data-arrived");
      row.getBoundingClientRect();
      row.setAttribute("data-arrived", "");
      timers.push(setTimeout(() => row.removeAttribute("data-arrived"), markedFor));
    };
    const stopDoubting = () => {
      if (doubting !== null) clearTimeout(doubting);
      doubting = null;
    };
    const release = () => {
      held = null;
      wanted = null;
      stopDoubting();
    };

    const look = () => {
      if (wanted !== null) {
        const row = rowOf(wanted.seq);
        const outcome = outcomeOf({ newest, found: row !== null, seq: wanted.seq });
        if (outcome === "land" && row !== null) {
          const { smooth } = wanted;
          release();
          held = row;
          stand(row, smooth);
          mark(row);
        } else if (outcome === "drop") release();
        else if (outcome === "doubt") {
          doubting ??= setTimeout(() => {
            doubting = null;
            if (wanted !== null && rowOf(wanted.seq) === null) release();
          }, droppedAfter);
        } else stopDoubting();
      } else if (held !== null) {
        if (held.isConnected) stand(held, false);
        else held = null;
      }
    };

    const sizes = new ResizeObserver(look);
    const rows = new MutationObserver(look);
    const column = scroller.firstElementChild;
    if (column !== null) sizes.observe(column);
    sizes.observe(scroller);
    rows.observe(scroller, { childList: true, subtree: true });
    const person = () => {
      if (held !== null || wanted !== null) release();
    };
    const keys = (event: KeyboardEvent) => {
      if (!event.repeat) person();
    };
    scroller.addEventListener("wheel", person, { passive: true });
    scroller.addEventListener("touchmove", person, { passive: true });
    scroller.addEventListener("pointerdown", person);
    document.addEventListener("keydown", keys, { capture: true });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        sizes.disconnect();
        rows.disconnect();
        scroller.removeEventListener("wheel", person);
        scroller.removeEventListener("touchmove", person);
        scroller.removeEventListener("pointerdown", person);
        document.removeEventListener("keydown", keys, { capture: true });
        stopDoubting();
        for (const timer of timers) clearTimeout(timer);
        timers = [];
      }),
    );

    yield* Effect.forkScoped(
      Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          args = next;
          look();
        }),
      ),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(arrivals, (at) =>
        Effect.sync(() => {
          const place = Schema.decodeUnknownOption(Place)(at);
          if (place._tag === "None") return;
          release();
          const id = ++asked;
          timers.push(
            setTimeout(() => {
              if (wanted?.id === id) release();
            }, waitsFor),
          );
          wanted = { id, seq: place.value.seq, smooth: rowOf(place.value.seq) !== null };
          look();
        }),
      ),
    );
    return yield* Effect.never;
  });
