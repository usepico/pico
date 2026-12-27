import * as Effect from "effect/Effect";
import type { Handover } from "./updater.ts";

const touches = ["pointerdown", "touchstart", "keydown", "focusin"] as const;

// The browser's side of Handover: the page is touched from the first press, key or focus of a field until
// the app comes to the front again, and is out of the way once the app is not in front.
export const browserHandover = (kept: Effect.Effect<void>): Handover => {
  let touched = false;
  const mayGo = () => document.visibilityState === "hidden" || !touched;
  for (const type of touches)
    addEventListener(
      type,
      () => {
        touched = true;
      },
      { capture: true, passive: true },
    );
  addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") touched = false;
  });
  return {
    mayGo: Effect.sync(mayGo),
    moment: Effect.callback<void>((resume) => {
      const check = () => {
        if (mayGo()) resume(Effect.void);
      };
      check();
      const types = [...touches, "visibilitychange"] as const;
      for (const type of types) addEventListener(type, check);
      return Effect.sync(() => {
        for (const type of types) removeEventListener(type, check);
      });
    }),
    kept,
  };
};
