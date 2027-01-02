import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import type { Hold } from "./scroll/hold.ts";

const field = (section: HTMLElement) =>
  section.querySelector("[data-message-field]")?.closest("form") ?? null;
const topIn = (section: HTMLElement, form: HTMLElement) =>
  form.getBoundingClientRect().top - section.getBoundingClientRect().top;

// A new session's message field stands in the middle of the Panel and goes to the bottom when the
// first message is sent. The field keeps its element: this reads where it stood on the new page
// and slides it from there to where the sent page puts it. It watches every box of the page, as
// a heading that wraps moves the field without changing the size of the section or the field.
export const SlideOnSend = Mount.make(
  "pico/conversation-ui/SlideOnSend",
  { args: { page: Schema.String }, beforeCommit: true },
  (section: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      let page = "";
      let stood = 0;
      const watch = new ResizeObserver(() => {
        const form = field(section);
        if (page === "new" && form !== null) stood = topIn(section, form);
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => watch.disconnect()));
      yield* Stream.runForEach(changes, ({ page: next }) =>
        Effect.sync(() => {
          const form = field(section);
          if (form === null) return;
          const slide = page === "new" && next === "starting" ? stood - topIn(section, form) : 0;
          page = next;
          watch.disconnect();
          if (next === "new") {
            for (const element of [section, ...section.querySelectorAll("*")])
              watch.observe(element);
            stood = topIn(section, form);
          }
          if (Math.abs(slide) < 1 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
          form.animate([{ transform: `translateY(${slide}px)` }, { transform: "none" }], {
            duration: 320,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          });
        }),
      );
      return Component.noop;
    }).pipe(Effect.scoped),
);

// The conversation keeps its bottom edge, so a detail that opens below a step button pushes the
// button up and out of view. After a press on a step button, with the pointer or Enter or Space,
// the hold keeps the button where it stood, until another pointer press, a key, a wheel turn or a touch
// move, or for one second. It arms on the press, as the click comes after the render.
export const keepInPlace = (scroller: HTMLElement, hold: Hold) =>
  Effect.gen(function* () {
    // The element to hold for a press: a step button, the row of the edit that is open, or what data-keeps-place
    // on the pressed control names: the control itself, its row, or the row that holds the open edit.
    const heldFor = (target: Element) => {
      const marked = target.closest<HTMLElement>("[data-keeps-place]");
      // Anything done in the edit, Discard, Send and Escape included, leaves the row where it stands.
      if (marked === null)
        return (
          target.closest("[data-slot]")?.closest("li") ?? target.closest("button[aria-expanded]")
        );
      switch (marked.dataset["keepsPlace"]) {
        case "row":
          return marked.closest("li");
        case "slot":
          return scroller.querySelector("[data-slot]")?.closest("li") ?? null;
        default:
          return marked;
      }
    };
    const press = (event: Event) => {
      const button =
        event.target instanceof Element &&
        (!(event instanceof KeyboardEvent) ||
          event.key === "Enter" ||
          event.key === " " ||
          event.key === "Escape")
          ? heldFor(event.target)
          : null;
      hold.step(button !== null && scroller.contains(button) ? button : null);
    };
    const release = () => hold.step(null);
    // The edit takes the focus as it is drawn; its caret is in view once the browser has put the selection there.
    const focused = (event: Event) => {
      if (event.target instanceof Element && event.target.closest("[data-slot]") !== null)
        queueMicrotask(hold.caret);
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        document.addEventListener("pointerdown", press, { capture: true });
        document.addEventListener("keydown", press, { capture: true });
        scroller.addEventListener("wheel", release, { passive: true });
        scroller.addEventListener("touchmove", release, { passive: true });
        scroller.addEventListener("focusin", focused);
      }),
      () =>
        Effect.sync(() => {
          document.removeEventListener("pointerdown", press, { capture: true });
          document.removeEventListener("keydown", press, { capture: true });
          scroller.removeEventListener("wheel", release);
          scroller.removeEventListener("touchmove", release);
          scroller.removeEventListener("focusin", focused);
        }),
    );
    return yield* Effect.never;
  });
