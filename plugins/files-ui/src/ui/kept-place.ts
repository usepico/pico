import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import { TabPlace } from "@usepico/ui/client";
import { scrolledEvent } from "../scrolled.ts";

// What a FilePage keeps for its tab: for each view that shows the file, how far its reader scrolled it.
// A file that another view or another path shows in the same tab, as a page embedded in another plugin's
// tab may, reads nothing of it.
const Kept = Schema.Struct({
  views: Schema.Record(Schema.String, Schema.Struct({ path: Schema.String, top: Schema.Finite })),
});
const decodeKept = Schema.decodeUnknownOption(Kept);

export const topOf = (value: Schema.Json | null, viewer: string, path: string) => {
  const view = Option.getOrUndefined(decodeKept(value))?.views[viewer];
  return view?.path === path ? view.top : null;
};

// How long after the reader's last input a scroll is still theirs: a wheel or a key goes on scrolling a
// little after the event.
const afterInput = 500;
// How long after an aim the scroll it made is counted as the reader's, so that it is kept.
const afterAim = 400;

const inputs = ["wheel", "touchstart", "touchmove", "keydown"] as const;

// Restores the place this tab kept for the view and the file, and keeps the place its reader scrolls to.
// A scroll that the reader did not make is not kept: the one that restoring makes, the one a content
// that is short or still loading clamps, and the one of an element that was detached and put back, which
// is also put back where it was. The reader is told by their input, since the scroll events of all of
// these look alike. A view that scrolls within itself, as a frame does, says the place by
// scrolledEvent, which bubbles up to this element.
export const Holding = Mount.make(
  "pico/files-ui/Holding",
  {
    args: { viewer: Schema.NullOr(Schema.String), path: Schema.String, aimed: Schema.String },
  },
  (node: HTMLElement, first, changes) =>
    Effect.gen(function* () {
      const place = yield* TabPlace;
      const services = yield* Effect.context<never>();
      const run = Effect.runSyncWith(services);
      let args = first;
      let readerUntil = 0;
      let held = false;
      let aimUntil = 0;
      let readerScrolled = false;
      let hidden = node.clientHeight === 0;
      let wanted =
        first.viewer === null
          ? null
          : run(Effect.map(place.last, (last) => topOf(last, first.viewer ?? "", first.path)));
      const now = () => performance.now();
      const aiming = (aimed: string) => {
        if (aimed === "") return;
        aimUntil = now() + afterAim;
        readerScrolled = true;
        wanted = null;
      };
      aiming(first.aimed);

      const keep = (top: number) => {
        wanted = top;
        const { viewer, path } = args;
        if (viewer === null) return;
        run(
          Effect.flatMap(place.last, (last) => {
            const views = Option.getOrUndefined(decodeKept(last))?.views ?? {};
            return place.keep({ views: { ...views, [viewer]: { path, top } } });
          }),
        );
      };
      const restore = () => {
        if (wanted === null) return;
        const reachable = Math.min(wanted, node.scrollHeight - node.clientHeight);
        if (Math.abs(node.scrollTop - reachable) > 1) node.scrollTop = wanted;
      };
      const reading = () => held || now() < readerUntil || now() < aimUntil;

      const onInput = () => {
        readerUntil = now() + afterInput;
      };
      const onDown = () => {
        held = true;
      };
      const onUp = () => {
        if (!held) return;
        held = false;
        readerUntil = now() + afterInput;
      };
      // A detached element starts at 0 when it is attached again, and nothing but a reader scrolls to 0 again.
      const lost = () => node.scrollTop === 0 && wanted !== null && wanted > 0;
      const onScroll = () => {
        if (!reading()) {
          if (lost()) restore();
          return;
        }
        readerScrolled = true;
        keep(Math.round(node.scrollTop));
      };
      // A reload can come before the scroll event of the last wheel event, and the window hands its statements
      // to the database worker in its own pagehide listener, which runs after a capturing one.
      const onLeave = () => {
        if (reading()) keep(Math.round(node.scrollTop));
      };
      const onScrolled = (event: Event) => {
        const top = (event as CustomEvent<unknown>).detail;
        if (typeof top === "number") keep(top);
      };
      const watching = new ResizeObserver(() => {
        const wasHidden = hidden;
        hidden = node.clientHeight === 0;
        if (hidden || held || now() < readerUntil) return;
        if (!readerScrolled || wasHidden || lost()) restore();
      });
      const watched = new Set<Element>();
      const watchChildren = () => {
        for (const child of node.children)
          if (!watched.has(child)) {
            watched.add(child);
            watching.observe(child);
          }
      };
      const children = new MutationObserver(watchChildren);

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          for (const type of inputs)
            node.addEventListener(type, onInput, { passive: true, capture: true });
          node.addEventListener("pointerdown", onDown, { capture: true });
          addEventListener("pointerup", onUp, { capture: true });
          addEventListener("pointercancel", onUp, { capture: true });
          addEventListener("pagehide", onLeave, { capture: true });
          node.addEventListener("scroll", onScroll, { passive: true });
          node.addEventListener(scrolledEvent, onScrolled);
          watching.observe(node);
          watchChildren();
          children.observe(node, { childList: true });
          restore();
        }),
        () =>
          Effect.sync(() => {
            for (const type of inputs) node.removeEventListener(type, onInput, { capture: true });
            node.removeEventListener("pointerdown", onDown, { capture: true });
            removeEventListener("pointerup", onUp, { capture: true });
            removeEventListener("pointercancel", onUp, { capture: true });
            removeEventListener("pagehide", onLeave, { capture: true });
            node.removeEventListener("scroll", onScroll);
            node.removeEventListener(scrolledEvent, onScrolled);
            watching.disconnect();
            children.disconnect();
          }),
      );
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          if (next.aimed !== args.aimed) aiming(next.aimed);
          args = next;
        }),
      );
    }).pipe(Effect.scoped, Effect.as(Component.noop)),
);
