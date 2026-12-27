import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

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
      Effect.timeoutOption("10 seconds"),
      Effect.asVoid,
    );
  });

// Gives the focus back to the element with data-autofocus in content once a tab that had it shows other
// props, and so builds its content again.
export const refocus = (content: HTMLElement) =>
  Effect.sync(() => {
    const field = content.querySelector<HTMLElement>("[data-autofocus]");
    field?.focus();
    return field !== null && document.activeElement === field;
  }).pipe(
    Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeoutOption("2 seconds"),
    Effect.asVoid,
  );
