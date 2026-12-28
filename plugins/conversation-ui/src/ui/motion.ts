import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";

const field = (section: HTMLElement) => section.querySelector("textarea")?.closest("form") ?? null;
const topIn = (section: HTMLElement, form: HTMLElement) =>
  form.getBoundingClientRect().top - section.getBoundingClientRect().top;

// A new session's message field stands in the middle of the Panel and goes to the bottom when the
// first message is sent. The field keeps its element: this reads where it stood on the new page
// and slides it from there to where the sent page puts it.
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
            watch.observe(section);
            watch.observe(form);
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

const scrollerOf = (button: HTMLElement) =>
  button.closest<HTMLElement>('[aria-label="Conversation"]');

// The conversation keeps its bottom edge, so a detail that opens below a step button pushes the
// button up and out of view. After a press on the button, with the pointer or Enter or Space, this
// scrolls the view back by whatever moves the button, until another pointer press, a key, a wheel
// turn or a touch, or for one second. It arms on the press, as the click comes after the render.
export const KeepInPlace = Mount.make(
  "pico/conversation-ui/KeepInPlace",
  {},
  (button: HTMLElement) =>
    Effect.gen(function* () {
      const scroller = button.closest<HTMLElement>('[aria-label="Conversation"]');
      const column = scroller?.firstElementChild;
      if (scroller === null || column === null || column === undefined) return Component.noop;
      let stood: number | null = null;
      let armedAt = 0;
      const offset = () =>
        button.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const keep = () => {
        if (stood === null || performance.now() - armedAt > 1000) return;
        const moved = offset() - stood;
        if (Math.abs(moved) >= 0.5) scroller.scrollTop += moved;
      };
      const press = (event: Event) => {
        const pressed =
          event.target instanceof Node &&
          button.contains(event.target) &&
          (event instanceof KeyboardEvent ? event.key === "Enter" || event.key === " " : true);
        stood = pressed ? offset() : null;
        armedAt = performance.now();
      };
      const release = () => {
        stood = null;
      };
      const watch = new ResizeObserver(keep);
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          document.addEventListener("pointerdown", press, { capture: true });
          document.addEventListener("keydown", press, { capture: true });
          scroller.addEventListener("wheel", release, { passive: true });
          scroller.addEventListener("touchstart", release, { passive: true });
          watch.observe(column);
        }),
        () =>
          Effect.sync(() => {
            document.removeEventListener("pointerdown", press, { capture: true });
            document.removeEventListener("keydown", press, { capture: true });
            scroller.removeEventListener("wheel", release);
            scroller.removeEventListener("touchstart", release);
            watch.disconnect();
          }),
      );
      return yield* Effect.never;
    }).pipe(Effect.scoped),
);
