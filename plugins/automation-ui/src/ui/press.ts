import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

// A click needs the mouse to go down and up on the same element. An update that moves a row between the two
// loses the click, so what pico sends waits while a press on a button or a link is under way.
const longest = 5000;

const waiting = new Set<() => void>();
const state: { pressed: boolean; timer: ReturnType<typeof setTimeout> | undefined } = {
  pressed: false,
  timer: undefined,
};

const release = () => {
  if (!state.pressed) return;
  state.pressed = false;
  clearTimeout(state.timer);
  for (const resume of [...waiting]) resume();
  waiting.clear();
};

// The click comes right after the release, so what waited is let go one task later.
const releaseAfterClick = () => void setTimeout(release, 0);

const press = (event: Event) => {
  const target = event.target;
  if (!(target instanceof Element) || target.closest("button, a, [role=button]") === null) return;
  state.pressed = true;
  clearTimeout(state.timer);
  // A release that no event told of must not leave a page as it is.
  state.timer = setTimeout(release, longest);
};

let installed = false;

const install = () => {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("pointerdown", press, true);
  window.addEventListener("pointerup", releaseAfterClick, true);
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
