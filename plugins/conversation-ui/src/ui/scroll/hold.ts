import * as Effect from "effect/Effect";
import { after } from "./after.ts";
import { scrollToShow } from "./arrival.ts";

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
  readonly place: (row: HTMLElement | null) => void;
  readonly correct: () => void;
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

// One owner of what the scroller keeps in place while content around it changes size, as the column-reverse
// scroller keeps its distance from the end and so moves everything above a change: the pressed step button,
// else the row a place names, else, only where the browser does not anchor the scroll itself, the text in the
// middle of the view. A correction is the distance between where the held thing stands and where it
// stood, read from the layout, so one made twice moves nothing.
const make = (scroller: HTMLElement): Hold & { readonly stop: () => void } => {
  const anchorless = !CSS.supports("overflow-anchor", "auto");
  let step: { readonly button: Element; readonly stood: number; readonly at: number } | null = null;
  let row: HTMLElement | null = null;
  let marks: Array<Mark> | null = null;
  let column: HTMLElement | null = null;
  let columnHeight = 0;
  let scrolled = false;
  let lastTop = scroller.scrollTop;
  let shifted = 0;
  let scrolling = false;
  let stopIdle: () => void = () => {};
  let frame = 0;

  const offset = (element: Element) =>
    element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  const atEnd = () => scroller.scrollTop >= -1;

  const shiftTo = (down: number) => {
    shifted = down;
    if (column !== null) column.style.marginBottom = down === 0 ? "" : `${-down}px`;
  };

  // The text at the middle of the view, where a place puts the row it names, and each box around it, in case
  // markdown draws the paragraph anew: from the column down, the first child that ends below the middle.
  const capture = () => {
    marks = null;
    scrolled = false;
    if (column === null) return;
    columnHeight = column.getBoundingClientRect().height;
    const view = scroller.getBoundingClientRect();
    const middle = view.top + view.height / 2;
    const chain: Array<Mark> = [];
    for (let node: Element = column; ;) {
      chain.push({ element: node, stood: offset(node) });
      const next = firstBelow(node.children, middle);
      if (next === null || next.getBoundingClientRect().top >= view.bottom) break;
      node = next;
    }
    marks = chain;
  };

  // How far below its place the held thing stands now, and how far off counts. The end of the conversation is
  // followed, never held.
  const held = () => {
    if (step !== null && step.button.isConnected && performance.now() - step.at <= stepHeldFor)
      return { off: offset(step.button) - step.stood, slack: 0.5, reading: false };
    if (row !== null && row.isConnected)
      return { off: scrollToShow(boxOf(row), boxOf(scroller)), slack: 1, reading: false };
    if (!anchorless || atEnd()) return null;
    if (marks === null) capture();
    const mark = marks?.findLast(({ element }) => element.isConnected);
    return mark === undefined
      ? null
      : { off: offset(mark.element) - mark.stood, slack: 0.5, reading: true };
  };

  const correct = () => {
    const now = held();
    if (now === null) {
      marks = null;
      return;
    }
    const far = Math.abs(now.off) >= now.slack;
    // A write to scrollTop stops a scroll the finger or its momentum carries on in iOS WebKit, so until the
    // scroll is idle the column moves by its bottom margin instead. A touch that starts in a page of
    // pico/html-ui sends no event to this window, so the scroll events tell.
    if (far && scrolling) shiftTo(shifted - now.off);
    // scrollBy with behavior instant, called in a ResizeObserver callback, is applied twice in iOS 18.3.
    else if (far) {
      scroller.scrollTo({ top: scroller.scrollTop + now.off, behavior: "instant" });
      lastTop = scroller.scrollTop;
    }
    if (!now.reading) marks = null;
    else if (far || scrolled || marks?.at(-1)?.element.isConnected === false) capture();
  };

  const arm = () => {
    stopIdle();
    stopIdle = after(scrollIdle, () => {
      scrolling = false;
      if (shifted === 0) return;
      shiftTo(0);
      correct();
    });
  };
  const settle = () => {
    frame = 0;
    if (column === null || column.getBoundingClientRect().height !== columnHeight) return;
    if (anchorless && !atEnd()) capture();
    scrolled = false;
  };
  const scrolls = () => {
    const top = scroller.scrollTop;
    if (top !== lastTop) {
      for (const mark of marks ?? []) mark.stood -= top - lastTop;
      lastTop = top;
      scrolling = true;
      arm();
    }
    scrolled = true;
    if (shifted !== 0 && atEnd()) shiftTo(0);
    frame ||= requestAnimationFrame(settle);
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
    marks = null;
    if (column !== null) sizes.observe(column);
  };
  sizes.observe(scroller);
  children.observe(scroller, { childList: true });
  link();
  scroller.addEventListener("scroll", scrolls, { passive: true });

  return {
    step: (button) => {
      step = button === null ? null : { button, stood: offset(button), at: performance.now() };
      marks = null;
    },
    place: (next) => {
      row = next;
      marks = null;
      if (next !== null) correct();
    },
    correct,
    stop: () => {
      sizes.disconnect();
      children.disconnect();
      scroller.removeEventListener("scroll", scrolls);
      stopIdle();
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
