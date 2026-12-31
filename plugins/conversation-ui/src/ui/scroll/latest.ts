import * as Effect from "effect/Effect";
import * as Mount from "effect/ui/Mount";
import { isAtEnd } from "./reading.ts";

export const latestAttribute = "data-latest";
const awayAttribute = "data-away";
const glideTime = 80;
const leastSpeed = 2;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// The scroller of the section the button stands in, which is its first child.
const scrollerOf = (button: HTMLElement) => {
  const scroller = button.parentElement?.firstElementChild;
  return scroller instanceof HTMLElement ? scroller : null;
};

// Marks the button while the view is more than 80 px from the end, and gives the focus to the message
// field when a key press is about to hide the button, while a pointer press leaves the focus where it
// was. Only scrolling is looked at: the rows are not.
export const WatchAway = Mount.make(
  "pico/conversation-ui/WatchAway",
  { args: {} },
  (button: HTMLElement) =>
    Effect.gen(function* () {
      const scroller = scrollerOf(button);
      if (scroller !== null) {
        const look = () => button.toggleAttribute(awayAttribute, !isAtEnd(scroller));
        const keepFocus = (event: Event) => event.preventDefault();
        const pressed = (event: MouseEvent) => {
          if (event.detail !== 0 && document.activeElement !== button) return;
          button.parentElement?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            look();
            scroller.addEventListener("scroll", look, { passive: true });
            button.addEventListener("mousedown", keepFocus);
            button.addEventListener("click", pressed);
          }),
          () =>
            Effect.sync(() => {
              scroller.removeEventListener("scroll", look);
              button.removeEventListener("mousedown", keepFocus);
              button.removeEventListener("click", pressed);
            }),
        );
      }
      return yield* Effect.never;
    }).pipe(Effect.scoped),
);

export interface Glide {
  readonly start: () => void;
  readonly stop: () => void;
  readonly gliding: () => boolean;
}

// Takes the scroller to its end, with the distance shrinking by the same share each frame and never slower than
// 2 px per ms, or at once under reduced motion. Each frame aims at the end as it is then, so it is the real
// end while rows far from the view get their height on the way, and while a reply grows at the end.
// stop() ends it where the view is.
export const glide = (scroller: HTMLElement): Glide => {
  let frame = 0;
  let gliding = false;
  const stop = () => {
    gliding = false;
    cancelAnimationFrame(frame);
  };
  return {
    start: () => {
      stop();
      if (reducedMotion()) return scroller.scrollTo({ top: 0, behavior: "instant" });
      gliding = true;
      let before = performance.now();
      const tick = (now: number) => {
        const passed = Math.max(0, now - before);
        before = now;
        const top = scroller.scrollTop;
        const step = Math.max(-top * (1 - Math.exp(-passed / glideTime)), leastSpeed * passed);
        if (step >= -top) {
          scroller.scrollTo({ top: 0, behavior: "instant" });
          return stop();
        }
        scroller.scrollTo({ top: top + step, behavior: "instant" });
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    },
    stop,
    gliding: () => gliding,
  };
};
