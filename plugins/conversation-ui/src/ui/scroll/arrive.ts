import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { SessionId } from "@usepico/transcript/api";
import { Arrivals, arrivingAttribute, Drafts, headOf } from "@usepico/ui/client";
import { Place, rowTypes } from "../../api.ts";
import { holdingAttribute, throughAttribute } from "../../places.ts";
import { after } from "./after.ts";
import { type Aim, markedFor, outcomeOf, scrollsWith, waitsFor } from "./arrival.ts";
import type { Hold } from "./hold.ts";
import { seqOf } from "./reading.ts";
import { earlierRow, keeping, rowNamed } from "./kept.ts";
import { glide, latestAttribute } from "./latest.ts";

interface Wanted {
  readonly seq: number;
  readonly aim: Aim;
  // The type and key of the row a kept place names; null for a jump.
  readonly kept: { readonly type: string; readonly row: string } | null;
}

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
// not show yet is waited for, for ten seconds at most once rows are there, and not once the rows were made from entries that
// hold its seq and none lists it. While a place waits, the scroller says so with an attribute, as the end it
// shows is not one the person came to see.
//
// The place this tab kept is taken the same way when the view mounts and when its element is attached again,
// with the row at the offset it stood at, and nothing is kept until the person scrolls. A kept row that is
// gone is replaced by the nearest earlier row that is left, or by the end. A jump that comes wins over it.
export const arrive = (scroller: HTMLElement, session: SessionId, hold: Hold) =>
  Effect.gen(function* () {
    const arrivals = yield* Arrivals;
    const drafts = yield* Drafts;
    let wanted: Wanted | null = null;
    let restoring: Wanted | null = null;
    let waitedAtEnd = false;
    let held: HTMLElement | null = null;
    let marked: HTMLElement | null = null;
    let stopWaiting: (() => void) | null = null;
    let stopMarking: (() => void) | null = null;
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
    const placeRow = (row: HTMLElement | null, aim?: Aim) => {
      held = row;
      hold.place(row, aim);
      const first = row === null ? null : seqOf(row);
      if (first === null) scroller.removeAttribute(holdingAttribute);
      else scroller.setAttribute(holdingAttribute, String(first));
    };
    const release = () => {
      toEnd.stop();
      letGo();
    };
    const letGo = () => {
      placeRow(null);
      wanted = null;
      restoring = null;
      stopWaiting?.();
      stopWaiting = null;
      arriving();
    };

    const land = (row: HTMLElement, aim: Aim, jump: boolean) => {
      stopWaiting?.();
      stopWaiting = null;
      wanted = null;
      placeRow(row, aim);
      arriving();
      if (jump) mark(row);
    };
    const look = (expired = false) => {
      if (wanted !== null) {
        const { seq, aim, kept } = wanted;
        if (kept !== null && stopWaiting === null && scroller.querySelector("[data-seqs]") !== null)
          stopWaiting = waitOut();
        const row = kept !== null ? rowNamed(scroller, kept) : rowOf(scroller, seq);
        const through = scroller
          .querySelector(`[${throughAttribute}]`)
          ?.getAttribute(throughAttribute);
        const outcome = outcomeOf({
          found: row !== null,
          through: through ? Number(through) : null,
          seq,
        });
        const gone = outcome === "drop" || (expired && outcome === "wait");
        const nearest = gone && kept !== null ? earlierRow(scroller, seq) : null;
        if (outcome === "land" && row !== null) land(row, aim, kept === null);
        else if (nearest !== null)
          land(nearest, seqOf(nearest) === seq ? aim : { offset: 0 }, false);
        else if (gone) {
          release();
          if (kept !== null) hold.end();
        }
      } else if (held !== null) {
        if (held.isConnected) hold.correct();
        else if (restoring !== null) want(restoring);
        else placeRow(null);
      }
    };
    // Ten seconds. A kept place starts them when the first row is there: pico may be slow to start.
    const waitOut = (): (() => void) => {
      const mine = after(waitsFor, () => {
        if (stopWaiting === mine) look(true);
      });
      return mine;
    };
    const want = (next: Wanted) => {
      release();
      waitedAtEnd = Math.abs(scroller.scrollTop) <= 1;
      restoring = next.kept !== null ? next : null;
      stopWaiting = next.kept === null ? waitOut() : null;
      wanted = next;
      arriving();
      look();
    };

    const rows = new MutationObserver(() => look());
    rows.observe(scroller, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [throughAttribute],
    });
    let lastPressHere = false;
    let fingerAt: number | null = null;
    const fingerRests = () => {
      if (fingerAt !== null && Math.abs(scroller.scrollTop - fingerAt) > 1) fingerAt = null;
      return fingerAt !== null;
    };
    const person = () => {
      if (held !== null || wanted !== null || toEnd.gliding()) release();
    };
    // A scroll of the outer scroller that no wheel or touch event here announced, such as one that an
    // embedded page chains. It is the person's when the view moved and the held row moved with it, or,
    // for a kept place that still waits for its row, when the view left the end it stood at.
    const scrolled = () => {
      const left =
        wanted !== null && wanted.kept !== null && waitedAtEnd && Math.abs(scroller.scrollTop) > 1;
      if (held !== null ? hold.away() : left) scrolledByPerson();
    };
    const scrolledByPerson = () => {
      lastPressHere = false;
      fingerAt = null;
      person();
    };
    // iOS sends no wheel event, and writing the scroll under a finger stops the scroll. A finger that comes
    // down on a held row or a kept place that waits ends the restore at once; the kept place stays as it was
    // while the view still stands where the finger came down, since a tap has not read anything. Any scroll
    // from there, by a finger, a button or a message, is kept. A jump that waits is not
    // ended by a touch on the rows, as for a press.
    const touchStarted = () => {
      if (held === null && wanted?.kept == null) return;
      scrolledByPerson();
      fingerAt = scroller.scrollTop;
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
    // The first animation is the mount's, which the mount restored from the kept place itself. Under load it
    // can come after the person has scrolled, and restoring then would stop their scroll.
    let mounted = false;
    const attached = (event: AnimationEvent) => {
      if (event.target !== scroller) return;
      if (!mounted) {
        mounted = true;
        if (held !== null) hold.correct();
        return;
      }
      const at = keep.last();
      if (held !== null) hold.correct();
      else if (wanted === null && !at.atEnd)
        want({ seq: at.message, aim: { offset: at.offset }, kept: at });
    };
    scroller.addEventListener("animationstart", attached);
    scroller.addEventListener("scroll", scrolled, { passive: true });
    scroller.addEventListener("wheel", scrolledByPerson, { passive: true });
    scroller.addEventListener("touchstart", touchStarted, { passive: true });
    scroller.addEventListener("touchmove", scrolledByPerson, { passive: true });
    scroller.addEventListener("pointerdown", pressed);
    document.addEventListener("keydown", keys, { capture: true });
    document.addEventListener("pointerdown", touched, { capture: true });
    scroller.parentElement?.addEventListener("click", latest);
    scroller.parentElement?.addEventListener("wheel", overButton, { passive: true });
    // After the listeners above, so a scroll that ends a hold does so before its place is kept.
    const keep = yield* keeping(
      scroller,
      () => restoring !== null || wanted !== null || fingerRests(),
      toEnd.gliding,
    );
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
        scroller.removeEventListener("animationstart", attached);
        scroller.removeEventListener("scroll", scrolled);
        scroller.removeEventListener("wheel", scrolledByPerson);
        scroller.removeEventListener("touchstart", touchStarted);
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

    const first = keep.last();
    if (!first.atEnd) want({ seq: first.message, aim: { offset: first.offset }, kept: first });

    yield* Stream.runForEach(arrivals, (at) =>
      Effect.sync(() => {
        const place = Schema.decodeUnknownOption(Place)(at);
        if (place._tag === "None") return;
        lastPressHere = false;
        want({ seq: place.value.seq, aim: place.value.align, kept: null });
      }),
    );
    return yield* Effect.never;
  });
