import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { after } from "./after.ts";
import type { SessionId } from "@usepico/transcript/api";
import { type Heir, Lines } from "@usepico/ui/client";

const ease = "cubic-bezier(0.2, 0, 0, 1)";
const slide = 72;
const within = 1500;

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Snapshot {
  readonly by: number;
  readonly row: HTMLElement;
  readonly ghosts: ReadonlyArray<{ readonly copy: HTMLElement; readonly box: DOMRect }>;
  readonly at: number;
}

const seen = (element: Element, view: DOMRect) => {
  const box = element.getBoundingClientRect();
  return box.bottom >= view.top && box.top <= view.bottom;
};

// A copy that only draws: no ids, no test ids, out of the tab order and hidden from readers.
const ghostOf = (element: HTMLElement) => {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const each of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
    each.removeAttribute("id");
    each.removeAttribute("data-testid");
    each.removeAttribute("data-seqs");
    each.removeAttribute("data-message-field");
    each.removeAttribute("data-autofocus");
  }
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  return copy;
};

const heirKey = (heir: Heir) =>
  heir._tag === "Edit" ? `edit:${heir.seq}` : `arrow:${heir.place ?? "first"}:`;

// Gives the focus to what Lines.heir names, once it is on the page: the Edit button of a message, or an arrow of
// a pager, the one named or else the other when that one has no version to go to. It acts after the window's
// own rule for the focus, which puts it in the message field when the element that had it is gone, and stops
// looking after a second and a half.
export const honouringHeir = (scroller: HTMLElement, session: SessionId) =>
  Effect.gen(function* () {
    const lines = yield* Lines;
    let stop: (() => void) | null = null;
    const find = (heir: Heir) => {
      const key = heirKey(heir);
      if (heir._tag === "Edit") return scroller.querySelector<HTMLElement>(`[data-heir="${key}"]`);
      const wanted = scroller.querySelector<HTMLElement>(`[data-heir="${key}${heir.side}"]`);
      if (wanted !== null && wanted.getAttribute("aria-disabled") !== "true") return wanted;
      return scroller.querySelector<HTMLElement>(
        `[data-heir="${key}${heir.side === "previous" ? "next" : "previous"}"]:not([aria-disabled="true"])`,
      );
    };
    const look = (heir: Heir) => {
      stop?.();
      const until = performance.now() + within;
      const watch = new MutationObserver(() => attempt());
      const attempt = () => {
        const found = find(heir);
        if (found !== null) {
          found.focus({ preventScroll: true });
          done();
        } else if (performance.now() > until) done();
      };
      const done = () => {
        watch.disconnect();
        cancel();
        stop = null;
      };
      const cancel = after(within, done);
      watch.observe(scroller, { subtree: true, childList: true, attributes: true });
      stop = done;
      // The window's own rule moves the focus in a microtask of the change, so this waits a frame.
      requestAnimationFrame(attempt);
    };
    yield* Effect.addFinalizer(() => Effect.sync(() => stop?.()));
    yield* Stream.runForEach(
      lines.of(session).pipe(
        Stream.map(({ heir }) => heir),
        Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
        Stream.catch(() => Stream.empty),
      ),
      (heir) => Effect.sync(() => (heir === null ? undefined : look(heir))),
    );
  });

// iOS opens the keyboard only for a focus() inside the tap's own handler, and the editor an Edit button or an
// arrow opens is drawn after it. So the tap gives the focus to the field that is there, the one at the bottom,
// and moves it to the editor in the change that draws it: iOS keeps the keyboard for a move between fields. The listener is on the window, in the capture phase, because the turn of an arrow is
// drawn by the time a listener lower in the page runs, and the arrow that was pressed is gone by then.
export const focusingForEdit = (scroller: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const watched = scroller.parentElement ?? scroller;
      let stop: (() => void) | null = null;
      const pressed = (event: Event) => {
        if (!(event.target instanceof Node) || !watched.contains(event.target)) return;
        if (!(event.target instanceof Element)) return;
        if (event.target.closest("[data-opens-editor]") === null) return;
        const fields = watched.querySelectorAll<HTMLElement>("[data-message-field]");
        const bottom = [...fields].find((field) => field.closest("[data-slot]") === null);
        if (bottom === undefined) return;
        bottom.focus({ preventScroll: true });
        stop?.();
        // The editor is drawn after the tap. The bottom field folds with it, and the move is made in the
        // microtask of the change, before the browser takes the focus off a hidden field.
        const look = new MutationObserver(() => {
          const editor = watched.querySelector<HTMLElement>("[data-slot] [data-message-field]");
          if (editor === null) return;
          editor.focus({ preventScroll: true });
          done();
        });
        const cancel = after(within, () => done());
        const done = () => {
          look.disconnect();
          cancel();
          stop = null;
        };
        look.observe(watched, { subtree: true, childList: true, attributes: true });
        stop = done;
      };
      window.addEventListener("click", pressed, { capture: true });
      return { watched, pressed, stopped: () => stop?.() };
    }),
    ({ watched, pressed, stopped }) =>
      Effect.sync(() => {
        window.removeEventListener("click", pressed, { capture: true });
        stopped();
      }),
  );

// The page turns, and the pager stays: when a control that says data-turns (1 for forward, -1 for back) is
// pressed, the old bubble, when data-turns-text says so, and the rows after its row are copied. Once the rows
// change, the copies slide out of the way, as the new ones slide in. Only rows in view move. With reduced
// motion nothing is copied.
export const turning = (scroller: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      let pending: Snapshot | null = null;
      const list = () => scroller.querySelector("ol");

      const take = (event: Event) => {
        pending = null;
        if (calm() || !(event.target instanceof Element)) return;
        const control = event.target.closest<HTMLElement>("[data-turns]");
        const escaped =
          event instanceof KeyboardEvent &&
          event.key === "Escape" &&
          event.target.closest("[data-slot]") !== null;
        if (
          event instanceof KeyboardEvent &&
          !escaped &&
          event.key !== "Enter" &&
          event.key !== " "
        )
          return;
        const row = escaped
          ? scroller.querySelector("[data-slot]")?.closest("li")
          : control?.dataset["turnsRow"] === "slot"
            ? scroller.querySelector("[data-slot]")?.closest("li")
            : control?.closest("li");
        const by = escaped ? -1 : Number(control?.dataset["turns"]);
        if (row == null || !Number.isFinite(by)) return;
        const view = scroller.getBoundingClientRect();
        const column = scroller.firstElementChild?.getBoundingClientRect();
        if (column === undefined) return;
        const moved: Array<HTMLElement> = [];
        const text = row.querySelector<HTMLElement>('[aria-label="User"]');
        if (text !== null && control?.dataset["turnsText"] !== undefined) moved.push(text);
        for (let next = row.nextElementSibling; next !== null; next = next.nextElementSibling)
          if (next instanceof HTMLElement && seen(next, view)) moved.push(next);
        pending = {
          by,
          row,
          at: performance.now(),
          ghosts: moved.map((each) => ({
            copy: ghostOf(each),
            box: (() => {
              const box = each.getBoundingClientRect();
              return new DOMRect(
                box.left - column.left,
                box.top - column.top,
                box.width,
                box.height,
              );
            })(),
          })),
        };
      };

      const play = () => {
        const taken = pending;
        pending = null;
        const column = scroller.firstElementChild;
        if (taken === null || !(column instanceof HTMLElement) || calm()) return;
        if (performance.now() - taken.at > within) return;
        const view = scroller.getBoundingClientRect();
        const distance = taken.by * slide;
        const row = taken.row.isConnected ? taken.row : null;
        const entering: Array<HTMLElement> = [];
        const text = row?.querySelector<HTMLElement>('[aria-label="User"]');
        if (text != null && taken.ghosts.length > 0) entering.push(text);
        if (row !== null)
          for (let next = row.nextElementSibling; next !== null; next = next.nextElementSibling)
            if (next instanceof HTMLElement && seen(next, view)) entering.push(next);
        for (const { copy, box } of taken.ghosts) {
          copy.style.cssText = `position:absolute;pointer-events:none;margin:0;max-width:none;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px`;
          column.append(copy);
          const done = () => copy.remove();
          copy
            .animate(
              [
                { transform: "none", opacity: 1 },
                { transform: `translateX(${-distance}px)`, opacity: 0 },
              ],
              { duration: 190, easing: "ease-out", fill: "both" },
            )
            .finished.then(done, done);
        }
        for (const each of entering)
          each.animate(
            [
              { transform: `translateX(${distance}px)`, opacity: 0 },
              { transform: "none", opacity: 1 },
            ],
            { duration: 300, easing: ease, delay: 30, fill: "backwards" },
          );
      };

      const changed = new MutationObserver((records) => {
        const taken = pending;
        if (taken === null) return;
        const rows = list();
        const turned = records.some(
          ({ type, target, attributeName }) =>
            (type === "childList" && target === rows) ||
            (type === "attributes" && attributeName === "data-seqs"),
        );
        if (turned) play();
      });
      changed.observe(scroller, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-seqs"],
      });
      const watched = scroller.parentElement ?? scroller;
      watched.addEventListener("click", take, { capture: true });
      watched.addEventListener("keydown", take, { capture: true });
      return { changed, watched, take };
    }),
    ({ changed, watched, take }) =>
      Effect.sync(() => {
        changed.disconnect();
        watched.removeEventListener("click", take, { capture: true });
        watched.removeEventListener("keydown", take, { capture: true });
      }),
  );
