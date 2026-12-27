import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";

// A click needs the mouse to go down and up on the same element. An update that moves a row between the two
// loses the click, so what pico sends waits while a press on a button or a link is under way.
const longest = 60_000;

const waiting = new Set<() => void>();
const state: { pressed: boolean; timer: Fiber.Fiber<void> | undefined } = {
  pressed: false,
  timer: undefined,
};

const later = (millis: number, run: () => void) =>
  Effect.runFork(Effect.sleep(millis).pipe(Effect.andThen(Effect.sync(run))));

const cancelTimer = () => {
  if (state.timer !== undefined) Effect.runFork(Fiber.interrupt(state.timer));
  state.timer = undefined;
};

const release = () => {
  if (!state.pressed) return;
  state.pressed = false;
  cancelTimer();
  const pending = Array.from(waiting);
  waiting.clear();
  for (const resume of pending) resume();
};

// The click follows the release at once, and ends the hold itself. A release with no click after it, because the
// pointer left the button, ends it one task later.
const releaseAfterClick = () => void later(10, release);

const press = (event: Event) => {
  const target = event.target;
  if (!(target instanceof Element) || target.closest("button, a, [role=button]") === null) return;
  state.pressed = true;
  cancelTimer();
  // A release that no event told of is told by the next pointermove with no button down. This is the last resort.
  state.timer = later(longest, release);
};

const moved = (event: Event) => {
  if ((event as MouseEvent).buttons === 0) release();
};

let installed = false;

const install = () => {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("pointerdown", press, true);
  window.addEventListener("pointerup", releaseAfterClick, true);
  window.addEventListener("click", release, true);
  window.addEventListener("pointermove", moved, true);
  window.addEventListener("pointercancel", release, true);
  window.addEventListener("dragstart", release, true);
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", release);
};

const untilReleased = Effect.callback<void>((resume) => {
  if (!state.pressed) return resume(Effect.void);
  const done = () => resume(Effect.void);
  waiting.add(done);
  return Effect.sync(() => void waiting.delete(done));
});

// The same stream, with each value held back while a press is under way. Values keep their order.
export const whilePressed = <A, E, R>(stream: Stream.Stream<A, E, R>): Stream.Stream<A, E, R> =>
  Stream.unwrap(
    Effect.sync(() => {
      install();
      return stream.pipe(Stream.mapEffect((value) => Effect.as(untilReleased, value)));
    }),
  );
