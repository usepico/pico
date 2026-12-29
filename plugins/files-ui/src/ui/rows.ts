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

export const MoveRows = Mount.makeStream("pico/files-ui/MoveRows", {}, (element: HTMLElement) =>
  Stream.callback<never>(() =>
    Effect.acquireRelease(
      Effect.sync(() => {
        element.addEventListener("keydown", moveFocus);
        return () => element.removeEventListener("keydown", moveFocus);
      }),
      (stop) => Effect.sync(stop),
    ),
  ),
);
