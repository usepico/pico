import * as Effect from "effect/Effect";
import { after } from "./after.ts";
import { type Aim, scrollToShow } from "./arrival.ts";

const stepHeldFor = 1000;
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
  readonly place: (row: HTMLElement | null, aim?: Aim) => void;
  readonly correct: () => void;
  // Takes the view to the end of the conversation.
  readonly end: () => void;
  // Whether the view moved since the hold last corrected it, and the held row moved with it, as the content
  // does under a scroll by the person. A layout change that the browser anchors moves the view and not the row.
  // The view standing where it stood before one of the hold's writes, until it has been seen anywhere else, is not.
  readonly away: () => boolean;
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

const holdsText = (element: Element) =>
  Array.from(element.childNodes).some((node) => node instanceof Text && node.data.trim() !== "");

// Holds the pressed step button, else the placed row, else (only without browser scroll anchoring) the text
// in the middle of the view; corrections come from the live layout, so a repeated one moves nothing.
const make = (scroller: HTMLElement): Hold & { readonly stop: () => void } => {
  const anchorless = !CSS.supports("overflow-anchor", "auto");
  let step: { readonly button: Element; readonly stood: number; readonly at: number } | null = null;
  let row: HTMLElement | null = null;
  let rowAim: Aim;
  let marks: Array<Mark> = [];
  let column: HTMLElement | null = null;
  let columnHeight = 0;
  let lastTop = scroller.scrollTop;
  let put = lastTop;
  let rowTop = Number.NaN;
  let shifted = 0;
  let wroteFrom: Array<number> = [];
  let stopIdle: (() => void) | null = null;
  let frame = 0;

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
    if (Math.abs(by) > 1) wroteFrom.push(scroller.scrollTop);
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

  const held = () => {
    // A view that is not shown has no layout to correct against.
    if (scroller.getBoundingClientRect().height === 0) return null;
    if (step !== null && step.button.isConnected && performance.now() - step.at <= stepHeldFor)
      return { off: offset(step.button) - step.stood, slack: 0.5, reading: false };
    if (row !== null && row.isConnected)
      return { off: scrollToShow(boxOf(row), boxOf(scroller), rowAim), slack: 1, reading: false };
    if (!anchorless || atEnd()) return null;
    const mark = marks.findLast(({ element }) => element.isConnected);
    return mark === undefined
      ? null
      : { off: fromBottom(mark.element) - mark.stood, slack: 0.5, reading: true };
  };

  const correct = () => {
    const now = held();
    const far = now !== null && Math.abs(now.off) >= now.slack;
    // iOS WebKit stops a scroll in progress when scrollTop is written, so shift the column until idle.
    if (far && stopIdle !== null) shiftTo(shifted - now.off);
    else if (far) write(now.off);
    if (now?.reading !== true || far) capture();
    put = scroller.scrollTop;
    rowTop = row?.getBoundingClientRect().top ?? Number.NaN;
  };

  let echo = false;
  // Judged once per scroll event, held row or not: an event at any position we did not write from ends the list.
  const judge = () => {
    echo = wroteFrom.some((from) => Math.abs(scroller.scrollTop - from) <= 1);
    if (!echo) wroteFrom = [];
  };

  const away = () => {
    if (row === null || !row.isConnected || step !== null) return false;
    // iOS 18.3 may send the scroll event of a write with the position, and the layout, from before it, or from
    // before an earlier write not yet seen, and later ones with the new position. That is no scroll by the person.
    if (echo) return false;
    const scrolled = scroller.scrollTop - put;
    const moved = row.getBoundingClientRect().top - rowTop;
    return Math.abs(scrolled) > 1 && Math.abs(moved + scrolled) <= 1;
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
    judge();
    if (!anchorless || echo) return;
    const top = scroller.scrollTop;
    if (top !== lastTop) {
      for (const mark of marks) mark.stood -= top - lastTop;
      lastTop = top;
      arm();
    }
    if (shifted !== 0 && atEnd()) shiftTo(0);
    frame ||= requestAnimationFrame(settle);
  };
  const settle = () => {
    frame = 0;
    if (column !== null && column.getBoundingClientRect().height === columnHeight) capture();
  };

  const sizes = new ResizeObserver(() => {
    link();
    correct();
    if (column !== null) columnHeight = column.getBoundingClientRect().height;
  });
  const children = new MutationObserver(() => link());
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
      step = button === null ? null : { button, stood: offset(button), at: performance.now() };
    },
    place: (next, aim) => {
      wroteFrom = [];
      row = next;
      rowAim = aim;
      if (next === null) return;
      step = null;
      correct();
    },
    correct,
    end: () => {
      if (!atEnd()) write(-scroller.scrollTop);
    },
    away,
    stop: () => {
      sizes.disconnect();
      children.disconnect();
      scroller.removeEventListener("scroll", scrolls);
      stopIdle?.();
      cancelAnimationFrame(frame);
      shiftTo(0);
    },
  };
};

export const holding = (scroller: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => make(scroller)),
    ({ stop }) => Effect.sync(stop),
  );
