import * as Effect from "effect/Effect";
import type { Handover } from "./updater.ts";

const touches = ["pointerdown", "touchstart", "keydown", "focusin"] as const;
const changes = [...touches, "visibilitychange"] as const;

// Whether the focus is on a field that takes text, where the keyboard is open or a hardware keyboard types.
const holdsText = () => {
  const element = document.activeElement;
  if (element === null || element === document.body) return false;
  if (element instanceof HTMLTextAreaElement) return !element.readOnly;
  if (element instanceof HTMLInputElement)
    return (
      !element.readOnly && !["button", "checkbox", "radio", "submit", "file"].includes(element.type)
    );
  return element instanceof HTMLElement && element.isContentEditable;
};

// The browser's side of Handover: the page is touched from the first press, key or focus of a field until
// the app comes to the front again with no field holding the focus, and is out of the way once the app is not
// in front.
export const browserHandover = (kept: Effect.Effect<boolean>): Handover => {
  let touched = false;
  const mayGo = () => document.visibilityState === "hidden" || (!touched && !holdsText());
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
  const listen = (check: () => void) => {
    for (const type of changes) addEventListener(type, check);
    return Effect.sync(() => {
      for (const type of changes) removeEventListener(type, check);
    });
  };
  return {
    mayGo: Effect.sync(mayGo),
    moment: Effect.callback<void>((resume) => {
      const check = () => {
        if (mayGo()) resume(Effect.void);
      };
      check();
      return listen(check);
    }),
    change: Effect.callback<void>((resume) => listen(() => resume(Effect.void))),
    kept,
  };
};
