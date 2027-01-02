// Frame by frame geometry of the message that is edited or turned: where its text box and the pressed arrow stand
// in every animation frame from the press until the page has settled.
import * as Effect from "effect/Effect";
import type { Window } from "./electron.ts";
import { promise } from "./layout-window.ts";

export interface Frame {
  readonly text: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
    // Which of the three it is: the field of an edit, an unsent message, or the text of a sent one.
    readonly kind: "edit" | "unsent" | "sent";
  } | null;
  // Where the conversation stood: its scroll, the room under its column, the heights of the column and the view.
  readonly scene: {
    readonly scroll: number;
    readonly room: string;
    readonly column: number;
    readonly view: number;
  } | null;
  readonly arrow: { readonly left: number; readonly top: number } | null;
  // How many visible "n/m" marks of a pager there are, copies that slide out included.
  readonly marks: number;
  // The bubble in the widest copy of a text that slides out, and how far its right edge is from the right edge of the copy.
  readonly ghost: { readonly width: number; readonly slack: number } | null;
}

type Recording = { readonly frames: Array<Frame>; stop: boolean };

// Records the frames of the user message number `index` (from 0, in the order of the conversation), and of the
// arrow whose test id is `arrow`, while `press` runs and for `settle` ms after it.
export const framesOf = (
  { page }: Window,
  index: number,
  arrow: string | null,
  press: Effect.Effect<unknown, unknown>,
  settle = 900,
) =>
  Effect.gen(function* () {
    yield* promise(() =>
      page.evaluate(
        ({ index, arrow }) => {
          const frames: Array<Frame> = [];
          (window as unknown as { __geometry?: Recording }).__geometry = { frames, stop: false };
          const visible = (element: Element) => {
            const box = element.getBoundingClientRect();
            return box.width > 0 && box.height > 0 && getComputedStyle(element).display !== "none";
          };
          const tick = () => {
            const row = document.querySelectorAll(
              '[data-testid="conversation-ui/row"][data-type$="/user"]',
            )[index];
            const bubble = row?.querySelector(
              '[data-testid="composer-ui/edit-form"],[data-testid="composer-ui/unsent-bubble"],[data-testid="conversation-ui/user-bubble"]',
            );
            const box = bubble?.getBoundingClientRect();
            const pressed =
              arrow === null
                ? undefined
                : [...document.querySelectorAll(`[data-testid="${arrow}"]`)].find(visible);
            const at = pressed?.getBoundingClientRect();
            const column = document.querySelector('[aria-label="Conversation"] > *');
            const bubbles = [
              ...(column?.querySelectorAll<HTMLElement>('[data-ghost="text"]') ?? []),
            ].flatMap((copy) => {
              const inner = copy.matches("form") ? copy : copy.querySelector("p,form");
              return inner === null
                ? []
                : [
                    {
                      width: inner.getBoundingClientRect().width,
                      slack:
                        copy.getBoundingClientRect().right - inner.getBoundingClientRect().right,
                    },
                  ];
            });
            const wide = bubbles.sort((a, b) => b.width - a.width)[0];
            const scroller = document.querySelector<HTMLElement>('[aria-label="Conversation"]');
            frames.push({
              scene:
                scroller === null
                  ? null
                  : {
                      scroll: scroller.scrollTop,
                      room:
                        (scroller.firstElementChild as HTMLElement | null)?.style.marginBottom ??
                        "",
                      column: column?.getBoundingClientRect().height ?? 0,
                      view: scroller.getBoundingClientRect().bottom,
                    },
              text:
                box === undefined
                  ? null
                  : {
                      left: box.left,
                      right: box.right,
                      top: box.top,
                      bottom: box.bottom,
                      kind: bubble?.matches('[data-testid="composer-ui/edit-form"]')
                        ? "edit"
                        : bubble?.matches('[data-testid="composer-ui/unsent-bubble"]')
                          ? "unsent"
                          : "sent",
                    },
              arrow: at === undefined ? null : { left: at.left, top: at.top },
              marks: [...document.querySelectorAll("span")].filter(
                (span) => /^\d+\/\d+$/u.test(span.textContent ?? "") && visible(span),
              ).length,
              ghost: wide ?? null,
            });
          };
          // Each frame is read in the task that follows its rendering, as what was painted.
          const channel = new MessageChannel();
          channel.port1.onmessage = tick;
          const next = () => {
            requestAnimationFrame(() => {
              channel.port2.postMessage(0);
              if (!(window as unknown as { __geometry?: Recording }).__geometry?.stop) next();
            });
          };
          next();
        },
        { index, arrow },
      ),
    );
    yield* press;
    yield* promise(() => page.waitForTimeout(settle));
    return yield* promise(() =>
      page.evaluate(() => {
        const recording = (window as unknown as { __geometry?: Recording }).__geometry;
        if (recording === undefined) return [];
        recording.stop = true;
        return recording.frames;
      }),
    );
  });
