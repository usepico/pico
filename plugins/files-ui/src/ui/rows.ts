import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";

const moves = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

// A keydown reaches the page as a payload with no element, and a message makes the 5000 rows draw again, which takes about 140 ms.
const moveFocus = (press: KeyboardEvent) => {
  if (!moves.has(press.key) || !(press.target instanceof HTMLElement)) return;
  const row = press.target.closest("li");
  const rows = row?.parentElement;
  const to = {
    ArrowDown: row?.nextElementSibling,
    ArrowUp: row?.previousElementSibling,
    Home: rows?.firstElementChild,
    End: rows?.lastElementChild,
  }[press.key];
  if (to === undefined) return;
  press.preventDefault();
  to?.querySelector("button")?.focus();
};

const buttonsOf = (list: HTMLElement) => [
  ...list.querySelectorAll<HTMLElement>("ul > li > button"),
];

const stops = new WeakMap<HTMLElement, HTMLElement>();

const settle = (list: HTMLElement) => {
  const buttons = buttonsOf(list);
  const kept = stops.get(list);
  const stop = kept !== undefined && buttons.includes(kept) ? kept : buttons[0];
  if (stop === undefined) return;
  stops.set(list, stop);
  for (const button of buttons) button.tabIndex = button === stop ? 0 : -1;
};

const rove = (list: HTMLElement, focus: FocusEvent) => {
  if (!(focus.target instanceof HTMLElement) || !focus.target.matches("ul > li > button")) return;
  stops.set(list, focus.target);
  for (const button of buttonsOf(list)) button.tabIndex = button === focus.target ? 0 : -1;
};

export const MoveRows = Mount.makeStream("pico/files-ui/MoveRows", {}, (element: HTMLElement) =>
  Stream.callback<never>(() =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const roving = (focus: FocusEvent) => rove(element, focus);
        const watching = new MutationObserver(() => settle(element));
        element.addEventListener("keydown", moveFocus);
        element.addEventListener("focusin", roving);
        watching.observe(element, { childList: true, subtree: true });
        settle(element);
        return () => {
          watching.disconnect();
          element.removeEventListener("keydown", moveFocus);
          element.removeEventListener("focusin", roving);
        };
      }),
      (stop) => Effect.sync(stop),
    ),
  ),
);
