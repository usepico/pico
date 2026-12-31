import * as Effect from "effect/Effect";
import * as Mount from "effect/ui/Mount";
import { isAtEnd } from "./reading.ts";

export const latestAttribute = "data-latest";
const awayAttribute = "data-away";
export const glidingAttribute = "data-gliding";
const glideLength = 450;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// The section the button stands in, and its scroller, which is the section's first child.
const sectionOf = (button: HTMLElement) => button.parentElement?.parentElement ?? null;
const scrollerOf = (button: HTMLElement) => {
  const scroller = sectionOf(button)?.firstElementChild;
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
          sectionOf(button)?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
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

// Takes the scroller to its end in 450 ms, or at once under reduced motion. The distance left falls by an
// ease-out curve of the time passed, and each frame measures it from where the end is then, so the view
// lands on the real end while rows far from it get their height on the way and while a reply grows, and
// never later than the 450 ms. While it runs the scroller carries an attribute. stop() ends it where the
// view is.
export const glide = (scroller: HTMLElement): Glide => {
  let frame = 0;
  let gliding = false;
  const stop = () => {
    gliding = false;
    scroller.removeAttribute(glidingAttribute);
    cancelAnimationFrame(frame);
  };
  return {
    start: () => {
      stop();
      if (reducedMotion()) return scroller.scrollTo({ top: 0, behavior: "instant" });
      gliding = true;
      scroller.setAttribute(glidingAttribute, "");
      const began = performance.now();
      let left = 1;
      const tick = (now: number) => {
        const progress = Math.min(1, Math.max(0, now - began) / glideLength);
        const next = (1 - progress) ** 3;
        if (next === 0) {
          scroller.scrollTo({ top: 0, behavior: "instant" });
          return stop();
        }
        scroller.scrollTo({ top: scroller.scrollTop * (next / left), behavior: "instant" });
        left = next;
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    },
    stop,
    gliding: () => gliding,
  };
};
