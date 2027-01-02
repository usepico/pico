import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Arrivals, arrivingAttribute, Drafts, headOf, Lines } from "@usepico/ui/client";
import { Place, rowTypes } from "../../api.ts";
import { holdingAttribute, throughAttribute } from "../../places.ts";
import { after } from "./after.ts";
import { type Align, markedFor, outcomeOf, scrollsWith, waitsFor } from "./arrival.ts";
import type { Hold } from "./hold.ts";
import { glide, latestAttribute } from "./latest.ts";

// The row of the message itself, the user's or the assistant's, and else the first row that lists the
// seq, as a rows handler may have left no row of those types.
const rowOf = (scroller: HTMLElement, seq: number) => {
  const listing = Array.from(scroller.querySelectorAll<HTMLElement>(`[data-seqs~="${seq}"]`));
  return (
    listing.find(({ dataset }) =>
      [rowTypes.user, rowTypes.assistant].some((type) => type === dataset.type),
    ) ??
    listing[0] ??
    null
  );
};

// Takes the places that opens name for this conversation, one at a time, and brings the row that holds the
// seq into view at once: in the middle, or at its top when it is taller than the view. The row is marked for
// 2.2 s, and stays where it was put, also when content above or below it finishes drawing, until the
// person scrolls, sends a message from the conversation, which also takes the view to the end,
// or another place comes. A row that does
// not show yet is waited for, for ten seconds at most, and not once the rows were made from entries that
// hold its seq and none lists it. While a place waits, the scroller says so with an attribute, as the end it
// shows is not one the person came to see.
export const arrive = (scroller: HTMLElement, session: SessionId, hold: Hold) =>
  Effect.gen(function* () {
    const arrivals = yield* Arrivals;
    const drafts = yield* Drafts;
    const lines = yield* Lines;
    let wanted: { readonly seq: number; readonly align: Align } | null = null;
    let held: HTMLElement | null = null;
    let marked: HTMLElement | null = null;
    let stopWaiting: (() => void) | null = null;
    let stopMarking: (() => void) | null = null;
    let revealing: Fiber.Fiber<unknown> = yield* Effect.forkScoped(Effect.void);
    // Whether the rows on the screen may be judged for the place: not while the window may still turn to an
    // older version for it, and not until the rows change after it did, as they are the rows of the version it
    // turned away from, with the newest seq they were made from.
    let turning:
      | { readonly _tag: "Pending" }
      | { readonly _tag: "Turned"; readonly through: string | null }
      | null = null;
    // Whether the window was turned to the version that holds the seq. The rows that come first may still be
    // those of the version it left, so none is judged to leave the seq out: the wait of ten seconds ends it.
    let turnedTo = false;
    const throughNow = () =>
      scroller.querySelector(`[${throughAttribute}]`)?.getAttribute(throughAttribute) ?? null;
    const toEnd = glide(scroller);

    const unmark = () => {
      stopMarking?.();
      stopMarking = null;
      marked?.removeAttribute("data-arrived");
      marked = null;
    };
    const mark = (row: HTMLElement) => {
      unmark();
      row.getBoundingClientRect();
      row.setAttribute("data-arrived", "");
      marked = row;
      stopMarking = after(markedFor, unmark);
    };
    const arriving = () => {
      if (wanted !== null) scroller.setAttribute(arrivingAttribute, "");
      else scroller.removeAttribute(arrivingAttribute);
    };
    const placeRow = (row: HTMLElement | null, align?: Align) => {
      held = row;
      hold.place(row, align);
      const first = row?.dataset["seqs"]?.split(" ")[0];
      if (first === undefined) scroller.removeAttribute(holdingAttribute);
      else scroller.setAttribute(holdingAttribute, first);
    };
    const release = () => {
      toEnd.stop();
      letGo();
    };
    const letGo = () => {
      turnedTo = false;
      revealing.interruptUnsafe();
      turning = null;
      placeRow(null);
      wanted = null;
      stopWaiting?.();
      stopWaiting = null;
      arriving();
    };

    const look = () => {
      if (wanted !== null) {
        const row = rowOf(scroller, wanted.seq);
        const through = throughNow();
        if (turning?._tag === "Turned" && through !== turning.through) turning = null;
        const outcome =
          turning !== null && row === null
            ? "wait"
            : outcomeOf({
                found: row !== null,
                through: through ? Number(through) : null,
                seq: wanted.seq,
              });
        if (outcome === "land" && row !== null) {
          stopWaiting?.();
          stopWaiting = null;
          const { align } = wanted;
          wanted = null;
          placeRow(row, align);
          arriving();
          mark(row);
        } else if (outcome === "drop" && !turnedTo) release();
      } else if (held !== null) {
        if (held.isConnected) hold.correct();
        else placeRow(null);
      }
    };

    const rows = new MutationObserver(look);
    rows.observe(scroller, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [throughAttribute],
    });
    let lastPressHere = false;
    const person = () => {
      if (held !== null || wanted !== null || toEnd.gliding()) release();
    };
    const scrolledByPerson = () => {
      lastPressHere = false;
      person();
    };
    const sends = () => {
      if (held !== null || wanted !== null) letGo();
      if (lastPressHere && !toEnd.gliding()) toEnd.start();
    };
    // A press ends a hold wherever it is, but a place that waits only at the scrollbar, the press on the
    // scroller itself, as a press on the rows that are drawn moves nothing.
    const pressed = (event: Event) => {
      if (held !== null || event.target === scroller) person();
    };
    const latest = (event: Event) => {
      if (
        !(event.target instanceof Element) ||
        event.target.closest(`[${latestAttribute}]`) === null
      )
        return;
      release();
      toEnd.start();
    };
    const overButton = (event: WheelEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(`[${latestAttribute}]`) !== null
      ) {
        scrolledByPerson();
        scroller.scrollBy({ top: event.deltaY });
      }
    };
    const inSection = (target: EventTarget | null) =>
      target instanceof Node && scroller.parentElement?.contains(target) === true;
    const touched = (event: Event) => {
      lastPressHere = inSection(event.target);
    };
    const keys = (event: KeyboardEvent) => {
      const { target } = event;
      touched(event);
      const here = target === document.body || inSection(target);
      if (here && scrollsWith(event.key, target)) scrolledByPerson();
    };
    scroller.addEventListener("wheel", scrolledByPerson, { passive: true });
    scroller.addEventListener("touchmove", scrolledByPerson, { passive: true });
    scroller.addEventListener("pointerdown", pressed);
    document.addEventListener("keydown", keys, { capture: true });
    document.addEventListener("pointerdown", touched, { capture: true });
    scroller.parentElement?.addEventListener("click", latest);
    scroller.parentElement?.addEventListener("wheel", overButton, { passive: true });
    let sent: Set<string> | null = null;
    yield* Effect.forkScoped(
      Stream.runForEach(drafts.all, (all) =>
        Effect.sync(() => {
          const ids = (
            all.find((draft) => draft.session === headOf(all, session))?.messages ?? []
          ).map(({ id }) => id);
          const before = sent;
          sent = new Set([...(before ?? []), ...ids]);
          if (before !== null && ids.some((id) => !before.has(id))) sends();
        }),
      ),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        rows.disconnect();
        scroller.removeEventListener("wheel", scrolledByPerson);
        scroller.removeEventListener("touchmove", scrolledByPerson);
        scroller.removeEventListener("pointerdown", pressed);
        document.removeEventListener("keydown", keys, { capture: true });
        document.removeEventListener("pointerdown", touched, { capture: true });
        scroller.parentElement?.removeEventListener("click", latest);
        scroller.parentElement?.removeEventListener("wheel", overButton);
        release();
        unmark();
      }),
    );

    yield* Stream.runForEach(arrivals, (at) =>
      Effect.gen(function* () {
        const place = Schema.decodeUnknownOption(Place)(at);
        if (place._tag === "None") return;
        lastPressHere = false;
        release();
        // A seq the window's line leaves out lies in an older version, which the window turns to once the
        // entries hold it, for as long as the place waits.
        yield* Fiber.interrupt(revealing);
        revealing = yield* Effect.forkScoped(
          lines.reveal(session, Seq.make(place.value.seq)).pipe(
            Effect.timeoutOption(waitsFor),
            Effect.tap((turned) =>
              Effect.sync(() => {
                if (turning === null) return;
                turnedTo = turned._tag === "Some" && turned.value;
                turning = turnedTo ? { _tag: "Turned", through: throughNow() } : null;
                look();
              }),
            ),
          ),
        );
        const { seq, align } = place.value;
        const mine = after(waitsFor, () => {
          if (stopWaiting === mine) release();
        });
        stopWaiting = mine;
        wanted = { seq, align };
        turning = { _tag: "Pending" };
        arriving();
        look();
      }),
    );
    return yield* Effect.never;
  });
