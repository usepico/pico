import type { Element as DomElement } from "happy-dom";

const stood = new Map<HTMLElement, number>();

// A scroller that holds the rows standAt places and moves them as scrollTo would.
export const scrollerOf = (element: DomElement) => {
  stood.clear();
  const scroller = element.querySelector('[aria-label="Conversation"]') as unknown as HTMLElement;
  const scrolled: Array<{ top: number; behavior: string }> = [];
  scroller.getBoundingClientRect = () => ({ top: 100, height: 400 }) as DOMRect;
  let scrollTop = 0;
  Object.defineProperty(scroller, "scrollTop", { get: () => scrollTop });
  scroller.scrollTo = ((options: { top: number; behavior: string }) => {
    const top = options.top - scrollTop;
    scrollTop = options.top;
    scrolled.push({ top, behavior: options.behavior });
    for (const [row, at] of stood) standAt(row, at - top);
  }) as never;
  return { scroller, scrolled };
};

export const rowOf = (element: DomElement, seq: number) =>
  element.querySelector(`[data-seqs~="${seq}"]`) as unknown as HTMLElement | null;

export const standAt = (row: HTMLElement, top: number) => {
  stood.set(row, top);
  row.getBoundingClientRect = () => ({ top, bottom: top + 40, height: 40 }) as DOMRect;
};
