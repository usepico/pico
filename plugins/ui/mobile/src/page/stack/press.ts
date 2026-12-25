import * as Effect from "effect/Effect";

// WebKit clicks what lies under the finger up to 50 ms after it left the screen.
const clickDue = "100 millis";
const slop = 10;

interface Press {
  readonly target: HTMLElement;
  readonly x: number;
  readonly y: number;
  readonly height: number;
}

const pressOf = ({ target, touches }: TouchEvent): Press | undefined => {
  const touch = touches[0];
  if (touch === undefined || touches.length > 1 || !(target instanceof Element)) return undefined;
  const pressed = target.closest<HTMLElement>("a, button, label");
  if (pressed === null) return undefined;
  return { target: pressed, x: touch.clientX, y: touch.clientY, height: window.innerHeight };
};

// The keyboard moves the page while it opens or closes, and WebKit then clicks whatever came under the
// finger, or nothing. This clicks what the finger went down on, once, when the finger held still.
export const keepPresses = (
  container: HTMLElement,
  run: (effect: Effect.Effect<void>) => unknown,
) => {
  let press: Press | undefined;

  const keyboardMoved = ({ height }: Press) => window.innerHeight !== height;

  const click = ({ target }: Press) => {
    press = undefined;
    // As WebKit does for a tap on anything but a field.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    target.click();
  };

  container.addEventListener("touchstart", (event) => void (press = pressOf(event)), {
    passive: true,
  });
  container.addEventListener(
    "touchmove",
    ({ touches: [touch] }) => {
      if (press === undefined || touch === undefined) return;
      if (Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > slop) press = undefined;
    },
    { passive: true },
  );
  container.addEventListener("touchcancel", () => void (press = undefined));
  container.addEventListener("touchend", (event) => {
    const ended = press;
    if (ended === undefined) return;
    if (keyboardMoved(ended)) {
      event.preventDefault();
      return click(ended);
    }
    const late = Effect.sync(() => {
      if (press !== ended) return;
      if (keyboardMoved(ended)) click(ended);
      press = undefined;
    });
    run(Effect.delay(late, clickDue));
  });
  container.addEventListener(
    "click",
    (event) => {
      const ended = press;
      press = undefined;
      if (ended === undefined || !keyboardMoved(ended)) return;
      if (event.target instanceof Node && ended.target.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      click(ended);
    },
    { capture: true },
  );
};
