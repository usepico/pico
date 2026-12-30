import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

const contentLoads = "10 seconds";

type Step = "stop" | "retry" | "landed";

const nextFrame = Effect.callback<void>((resume) => {
  const frame = requestAnimationFrame(() => resume(Effect.void));
  return Effect.sync(() => cancelAnimationFrame(frame));
});

// Runs `step` until the focus has landed and has survived the next frame, or the person has moved it. An
// element takes no focus until dockview's frame shows its Panel, and that same frame may still hide what
// was shown before, so a step is tried again at each frame as well as every 20 ms, and a landing counts
// once a frame has passed over it.
const untilLanded = (step: () => Step) =>
  Effect.gen(function* () {
    for (;;) {
      const now = step();
      if (now === "stop") return;
      if (now === "landed") {
        yield* nextFrame;
        if (step() !== "retry") return;
      } else
        yield* nextFrame.pipe(
          Effect.timeoutOrElse({ duration: "20 millis", orElse: () => Effect.void }),
        );
    }
  }).pipe(Effect.timeoutOption(contentLoads), Effect.asVoid);

// Where the focus is when a step finds it moved by something other than the person: on the page itself,
// which is where it falls when the element that had it is hidden or removed. A tab's title is never hidden
// that way, so a focus on the page after the title had it is where the person put it.
const withNobody = (active: Element | null) => active === null || active === document.body;

// The text field the person last clicked, until their next key: a shortcut that opens a tab answers after
// the person may have clicked elsewhere, and what they clicked then is where they want the focus.
let clicked: Element | null = null;
if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    ({ target }) =>
      void (clicked =
        target instanceof Element ? target.closest("input, textarea, [contenteditable]") : null),
    true,
  );
  document.addEventListener("keydown", () => void (clicked = null), true);
}

// Moves the focus to the element with data-autofocus in the content of the tab a person has just opened,
// unless the person types in a field or moves the focus meanwhile. The content may still have to load.
export const focusOpened = (content: HTMLElement) =>
  Effect.suspend(() => {
    const from = document.activeElement;
    const typing = from?.matches("input, textarea, [contenteditable]") === true;
    if (!navigator.userActivation.isActive || typing) return Effect.void;
    let ours: Element | null = null;
    return untilLanded(() => {
      const active = document.activeElement;
      if (!(ours === null ? active === from : active === ours) && !withNobody(active))
        return "stop";
      const field = content.querySelector<HTMLElement>("[data-autofocus]");
      field?.focus();
      if (field === null || document.activeElement !== field) return "retry";
      ours = field;
      return "landed";
    });
  });

// Puts the focus where a click on a tab a shortcut has just shown would: on the tab's title, which a click
// focuses, at once so that keys work, and in the element with data-autofocus of its content once that
// appears, so that typing works, unless the person moves the focus meanwhile. A focus already inside the
// content stays. With `pull` the element with data-autofocus gets the focus from anywhere in the tab, and
// stays alone only when it has the focus already, while a content without such an element keeps a focus
// inside it as it is.
export const focusShown = (content: HTMLElement, title: () => HTMLElement | null, pull = false) =>
  Effect.suspend(() => {
    const fieldOf = () => content.querySelector<HTMLElement>("[data-autofocus]");
    if (pull && clicked !== null && clicked === document.activeElement) return Effect.void;
    const inside = content.contains(document.activeElement);
    const start = fieldOf();
    if (inside && (!pull || start === null || document.activeElement === start)) return Effect.void;
    const before = document.activeElement;
    let ours: Element | null = null;
    let inField = false;
    return untilLanded(() => {
      const active = document.activeElement;
      const mine = ours === null ? active === before : active === ours;
      if (!mine && !(withNobody(active) && (ours === null || inField))) return "stop";
      const field = fieldOf();
      const target = field ?? title();
      target?.focus();
      if (document.activeElement === target) ours = target;
      if (target === null) return "landed";
      inField = inField || (field !== null && document.activeElement === field);
      return field !== null && document.activeElement === field ? "landed" : "retry";
    });
  });

// What a tab's content had the focus on, to give it back once a tab that shows other props builds its
// content again: the element by its label, or else the one that asks for the focus, with its selection.
export const focusIn = (content: HTMLElement) => {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !content.contains(active)) return undefined;
  const label = active.getAttribute("aria-label");
  const selection: [number | null, number | null] | undefined =
    active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
      ? [active.selectionStart, active.selectionEnd]
      : undefined;
  return {
    find: (inside: HTMLElement) =>
      inside.querySelector<HTMLElement>(
        label === null ? "[data-autofocus]" : `[aria-label=${JSON.stringify(label)}]`,
      ),
    selection,
  };
};

export const refocus = (content: HTMLElement, had: NonNullable<ReturnType<typeof focusIn>>) =>
  Effect.sync(() => {
    const field = had.find(content);
    field?.focus();
    if (
      had.selection !== undefined &&
      (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
    )
      field.setSelectionRange(...had.selection);
    return field !== null && document.activeElement === field;
  }).pipe(
    Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeoutOption("2 seconds"),
    Effect.asVoid,
  );
