import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

const contentLoads = "10 seconds";

// Moves the focus to the element with data-autofocus in the content of the tab a person has just opened,
// unless the person types in a field or moves the focus meanwhile. The content may still have to load, and
// an element takes no focus until dockview has shown its Panel.
export const focusOpened = (content: HTMLElement) =>
  Effect.suspend(() => {
    const from = document.activeElement;
    const typing = from?.matches("input, textarea, [contenteditable]") === true;
    if (!navigator.userActivation.isActive || typing) return Effect.void;
    return Effect.sync(() => {
      if (document.activeElement !== from && document.activeElement !== document.body) return true;
      const field = content.querySelector<HTMLElement>("[data-autofocus]");
      field?.focus();
      return field !== null && document.activeElement === field;
    }).pipe(
      Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("20 millis") }),
      Effect.timeoutOption(contentLoads),
      Effect.asVoid,
    );
  });

// Puts the focus where a click on a tab a shortcut has just shown would: on the tab's title, which a click
// focuses, at once so that keys work, and in the element with data-autofocus of its content once that
// appears, so that typing works, unless the person moves the focus meanwhile. A focus already inside the
// content stays, unless `pull` asks for the element with data-autofocus from anywhere in the tab, which
// stays alone only when it has the focus already. Repeats until the Panel shows the tab.
export const focusShown = (content: HTMLElement, title: () => HTMLElement | null, pull = false) =>
  Effect.suspend(() => {
    const fieldOf = () => content.querySelector<HTMLElement>("[data-autofocus]");
    if (pull ? document.activeElement === fieldOf() : content.contains(document.activeElement))
      return Effect.void;
    const before = document.activeElement;
    let ours: Element | null = null;
    return Effect.sync(() => {
      const active = document.activeElement;
      const mine = ours === null ? active === before || active === document.body : active === ours;
      if (!mine) return true;
      const field = fieldOf();
      const target = field ?? title();
      target?.focus();
      if (document.activeElement === target) ours = target;
      return target === null || (field !== null && document.activeElement === field);
    }).pipe(
      Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("20 millis") }),
      Effect.timeoutOption(contentLoads),
      Effect.asVoid,
    );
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
