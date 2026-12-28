import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import { element } from "@usepico/ui-page/element";

const shownFor = 7_000;

// One line at the window's bottom, with a button, that goes after seven seconds and waits while
// the pointer is on it or the focus is in it. A new notice replaces the one in view. Its text is
// read out as it appears.
export const makeNotice = (parent: HTMLElement) =>
  Effect.gen(function* () {
    const notice = element("div", "pico-notice");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    const text = element("span", "pico-notice-text");
    const button = element("button", "pico-notice-button");
    notice.append(text, button);
    parent.append(notice);

    const run = yield* FiberHandle.runtime(yield* FiberHandle.make())<never>();
    let action = () => {};
    let left = shownFor;
    let since = 0;
    let holds = { pointer: false, focus: false };

    const hide = () => {
      run(Effect.void);
      notice.hidden = true;
      holds = { pointer: false, focus: false };
    };
    const start = () =>
      run(
        Effect.gen(function* () {
          since = yield* Clock.currentTimeMillis;
          yield* Effect.sleep(left);
          notice.hidden = true;
        }),
      );
    const hold = (next: Partial<typeof holds>) => {
      const was = holds.pointer || holds.focus;
      holds = { ...holds, ...next };
      if (notice.hidden || was === (holds.pointer || holds.focus)) return;
      if (was) start();
      else
        run(
          Effect.map(Clock.currentTimeMillis, (now) => {
            left -= now - since;
          }),
        );
    };
    notice.addEventListener("pointerenter", () => hold({ pointer: true }));
    notice.addEventListener("pointerleave", () => hold({ pointer: false }));
    notice.addEventListener("focusin", () => hold({ focus: true }));
    notice.addEventListener("focusout", () => hold({ focus: false }));
    button.addEventListener("click", () => {
      hide();
      action();
    });

    return {
      show: (message: string, label: string, act: () => void) => {
        text.textContent = message;
        button.textContent = label;
        action = act;
        left = shownFor;
        notice.hidden = false;
        if (holds.pointer || holds.focus) run(Effect.void);
        else start();
      },
      hide,
    };
  });
