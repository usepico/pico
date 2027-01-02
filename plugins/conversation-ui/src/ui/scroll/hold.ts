import * as Effect from "effect/Effect";
import { after } from "./after.ts";
import { type Align, scrollToShow } from "./arrival.ts";

const stepHeldFor = 1000;
const stepHeldAtMost = 5000;
const scrollIdle = 150;

const boxOf = (element: Element) => {
  const { top, height } = element.getBoundingClientRect();
  return { top, height };
};

interface Mark {
  readonly element: Element;
  stood: number;
}

export interface Hold {
  readonly step: (button: Element | null) => void;
  readonly place: (row: HTMLElement | null, align?: Align) => void;
  readonly correct: () => void;
  // Brings the caret of the field that has the focus into view, moving the text as little as it takes, together
  // with whatever else is held now.
  readonly caret: () => void;
}

// The first of the boxes, stacked top to bottom, that ends below the line.
const firstBelow = (boxes: HTMLCollection, line: number) => {
  let low = 0;
  let high = boxes.length;
  while (low < high) {
    const half = (low + high) >> 1;
    if ((boxes.item(half)?.getBoundingClientRect().bottom ?? Infinity) > line) high = half;
    else low = half + 1;
  }
  return boxes.item(low);
};

// How to find the element again, by what the page names it with: the heir key of a control, or the first seq of a row.
const finderIn = (scroller: HTMLElement) => (button: Element) => () => {
  const heir = button.closest<HTMLElement>("[data-heir]")?.dataset["heir"];
  if (heir !== undefined) return scroller.querySelector(`[data-heir="${CSS.escape(heir)}"]`);
  const first = button.getAttribute("data-seqs")?.split(" ")[0];
  if (first === undefined) return null;
  const rows = scroller.querySelectorAll(`[data-seqs~="${first}"]`);
  return (
    Array.from(rows).find((row) => row.getAttribute("data-type")?.endsWith("/user")) ??
    rows[0] ??
    null
  );
};

// Where the caret of the field that has the focus is, or the bottom of the field when the browser gives no box for it.
const caretBox = (scroller: HTMLElement) => {
  const field = document.activeElement;
  if (!(field instanceof HTMLElement) || !scroller.contains(field)) return null;
  const selection = getSelection();
  const range =
    selection !== null && selection.rangeCount > 0 && selection.isCollapsed
      ? selection.getRangeAt(0)
      : null;
  const box = range?.getClientRects()[0] ?? range?.getBoundingClientRect();
  if (box !== undefined && (box.height > 0 || box.width > 0)) return box;
  const { bottom } = field.getBoundingClientRect();
  return { top: bottom - 24, bottom };
};

const holdsText = (element: Element) =>
  Array.from(element.childNodes).some((node) => node instanceof Text && node.data.trim() !== "");

// Holds the pressed step button, else the placed row, else (only without browser scroll anchoring) the text
// in the middle of the view; corrections come from the live layout, so a repeated one moves nothing.
const make = (scroller: HTMLElement): Hold & { readonly stop: () => void } => {
  const finder = finderIn(scroller);
  const anchorless = !CSS.supports("overflow-anchor", "auto");
  let step: {
    button: Element;
    readonly find: () => Element | null;
    readonly stood: number;
    // The last time the page drew again while the control was held.
    seen: number;
    // The row the control stood in, to hold while the control is not drawn yet.
    readonly row: () => Element | null;
    readonly rowStood: number;
    readonly at: number;
  } | null = null;
  let row: HTMLElement | null = null;
  let rowAlign: Align;
  let marks: Array<Mark> = [];
  let column: HTMLElement | null = null;
  let columnHeight = 0;
  let lastTop = scroller.scrollTop;
  let shifted = 0;
  let caretUntil = 0;
  let stopIdle: (() => void) | null = null;
  let frame = 0;
  let looping = 0;

  const offset = (element: Element) =>
    element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  // The scroller keeps the distance from its bottom edge when its own height changes.
  const fromBottom = (element: Element) =>
    element.getBoundingClientRect().top - scroller.getBoundingClientRect().bottom;
  const atEnd = () => scroller.scrollTop >= -1;

  const shiftTo = (down: number) => {
    shifted = down;
    if (column !== null) column.style.marginBottom = down === 0 ? "" : `${-down}px`;
  };

  const write = (by: number) => {
    // iOS 18.3 applies scrollBy twice in a ResizeObserver callback.
    scroller.scrollTo({ top: scroller.scrollTop + by, behavior: "instant" });
    lastTop = scroller.scrollTop;
  };

  // Marks the boxes from the column down to the one holding the middle's text, in case markdown redraws it.
  const capture = () => {
    marks = [];
    if (!anchorless || column === null) return;
    columnHeight = column.getBoundingClientRect().height;
    const view = scroller.getBoundingClientRect();
    const middle = view.top + view.height / 2;
    for (let node: Element = column; ;) {
      marks.push({ element: node, stood: fromBottom(node) });
      if (holdsText(node)) break;
      const next = firstBelow(node.children, middle);
      if (next === null || next.getBoundingClientRect().top >= view.bottom) break;
      node = next;
    }
  };

  // How far the text must move, up when positive, for the caret to be in view once it has moved by `off`.
  const toCaret = (off: number) => {
    if (performance.now() > caretUntil) return 0;
    const box = caretBox(scroller);
    if (box === null) return 0;
    const view = scroller.getBoundingClientRect();
    const bottom = box.bottom - off;
    const top = box.top - off;
    if (bottom > view.bottom) return bottom - view.bottom;
    if (top < view.top) return top - view.top;
    return 0;
  };

  const held = () => {
    const base = heldBase();
    if (performance.now() > caretUntil) return base;
    const off = base?.off ?? 0;
    const extra = toCaret(off);
    if (extra === 0) return base;
    return { off: off + extra, slack: 0.5, reading: false };
  };

  // The pressed control, or the one that took its place when the page drew it again: a pager does when the
  // edit it stood in goes away, and a row when the list makes its rows again.
  // A press holds until the page has been quiet for a second, and five seconds at most: the draw that follows a
  // press may come in several tasks, and a slow one may start late.
  const holding = (now: number) =>
    step !== null && now - step.seen <= stepHeldFor && now - step.at <= stepHeldAtMost;

  const pressed = (current: NonNullable<typeof step>) => {
    if (current.button.isConnected) return current.button;
    const again = current.find();
    if (again !== null) current.button = again;
    return again;
  };

  const heldBase = () => {
    const current = step;
    if (current !== null && holding(performance.now())) {
      const button = pressed(current);
      if (button !== null)
        return { off: offset(button) - current.stood, slack: 0.5, reading: false };
      const inRow = current.row();
      if (inRow !== null)
        return { off: offset(inRow) - current.rowStood, slack: 0.5, reading: false };
    }
    if (row !== null && row.isConnected)
      return { off: scrollToShow(boxOf(row), boxOf(scroller), rowAlign), slack: 1, reading: false };
    if (!anchorless || atEnd()) return null;
    const mark = marks.findLast(({ element }) => element.isConnected);
    return mark === undefined
      ? null
      : { off: fromBottom(mark.element) - mark.stood, slack: 0.5, reading: true };
  };

  // Moves the text up by `by`, or down when negative. The scroller is column-reverse: it cannot scroll below its
  // end, so what the scroll cannot give is room below the column, which goes first when the text moves down.
  const move = (by: number) => {
    if (by < 0) {
      const back = Math.min(-by, -shifted);
      if (back > 0) shiftTo(shifted + back);
      if (by + back <= -0.5) write(by + back);
      return;
    }
    const before = scroller.scrollTop;
    write(by);
    const rest = by - (scroller.scrollTop - before);
    if (rest >= 0.5) shiftTo(shifted - rest);
  };

  const correct = () => {
    const now = held();
    const far = now !== null && Math.abs(now.off) >= now.slack;
    // iOS WebKit stops a scroll in progress when scrollTop is written, so shift the column until idle.
    if (far && stopIdle !== null) shiftTo(shifted - now.off);
    else if (far) move(now.off);
    if (now?.reading !== true || far) capture();
  };

  // For as long as something is held, the text is put back at the start of every frame, before anything is painted,
  // whichever task changed the layout.
  // The browser's own scroll anchoring is off meanwhile: it acts after the layout that the corrections here read.
  const watch = () => {
    if (looping !== 0) return;
    scroller.style.overflowAnchor = "none";
    const tick = () => {
      looping = 0;
      const now = performance.now();
      if (!holding(now) && now > caretUntil) {
        scroller.style.overflowAnchor = "";
        return;
      }
      correct();
      looping = requestAnimationFrame(tick);
    };
    looping = requestAnimationFrame(tick);
  };

  const arm = () => {
    stopIdle?.();
    stopIdle = after(scrollIdle, () => {
      stopIdle = null;
      if (shifted === 0) return;
      const by = -shifted;
      shiftTo(0);
      write(by);
    });
  };
  // A touch that starts in an iframe sends no event to this window, so scroll events tell when the person scrolls.
  const scrolls = () => {
    const top = scroller.scrollTop;
    const before = lastTop;
    if (top !== lastTop) {
      for (const mark of marks) mark.stood -= top - lastTop;
      lastTop = top;
      if (anchorless || (shifted !== 0 && Math.abs(top - before) > 2)) arm();
    }
    if (!anchorless) return;
    if (shifted !== 0 && atEnd() && stopIdle !== null) shiftTo(0);
    frame ||= requestAnimationFrame(settle);
  };
  const settle = () => {
    frame = 0;
    if (column !== null && column.getBoundingClientRect().height === columnHeight) capture();
  };

  const sizes = new ResizeObserver(() => {
    link();
    const grown = column === null ? 0 : column.getBoundingClientRect().height - columnHeight;
    // Room below the column that nothing holds is taken back as the column grows.
    if (shifted < 0 && grown > 0 && held() === null) shiftTo(Math.min(0, shifted + grown));
    else correct();
    if (column !== null) columnHeight = column.getBoundingClientRect().height;
  });
  const children = new MutationObserver(() => link());
  // Every change of the rows is put right before anything is painted.
  const drawn = new MutationObserver(() => {
    if (step !== null && holding(performance.now())) step.seen = performance.now();
    if (looping !== 0) correct();
  });
  // A row that gets near the view is drawn at its own height by an attribute that an observer of the page sets after
  // the layout, so that change is put right in its own task too.
  drawn.observe(scroller, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-near", "data-open"],
  });
  const link = () => {
    const next = scroller.firstElementChild;
    if (next === column) return;
    if (column !== null) sizes.unobserve(column);
    column = next instanceof HTMLElement ? next : null;
    shifted = 0;
    if (column !== null) sizes.observe(column);
    capture();
  };
  sizes.observe(scroller);
  children.observe(scroller, { childList: true });
  link();
  scroller.addEventListener("scroll", scrolls, { passive: true });

  return {
    step: (button) => {
      step =
        button === null
          ? null
          : {
              button,
              find: finder(button),
              stood: offset(button),
              seen: performance.now(),
              row: finder(button.closest("li") ?? button),
              rowStood: offset(button.closest("li") ?? button),
              at: performance.now(),
            };
      if (step !== null) watch();
    },
    place: (next, align) => {
      row = next;
      rowAlign = align;
      if (next === null) return;
      step = null;
      correct();
    },
    correct,
    caret: () => {
      caretUntil = performance.now() + stepHeldFor;
      correct();
      watch();
    },
    stop: () => {
      sizes.disconnect();
      children.disconnect();
      drawn.disconnect();
      scroller.removeEventListener("scroll", scrolls);
      stopIdle?.();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(looping);
      scroller.style.overflowAnchor = "";
      shiftTo(0);
    },
  };
};

export const holding = (scroller: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => make(scroller)),
    ({ stop }) => Effect.sync(stop),
  );
