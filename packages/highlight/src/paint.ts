import { slices, type Slices, type Syntax } from "./highlight.ts";
import { syntaxClass } from "./syntax.ts";

const slice = 16384;
const firstBudget = 8;
const laterBudget = 10;
const longestLine = 65536;

export interface PaintPiece {
  readonly target: HTMLElement;
  readonly source: number;
  readonly start: number;
  readonly end: number;
  readonly classes?: Readonly<Partial<Record<Syntax, string>>>;
}

export interface PaintUnit {
  readonly element: HTMLElement;
  readonly pieces: ReadonlyArray<PaintPiece>;
}

interface Placed {
  readonly syntax: Syntax | undefined;
  readonly start: number;
  readonly end: number;
}

interface Source {
  readonly text: string;
  readonly placed: Array<Placed>;
  slices: Slices | undefined;
  at: number;
}

interface State {
  readonly unit: PaintUnit;
  colored: boolean;
}

const scrollerOf = (node: HTMLElement) => {
  for (let each = node.parentElement; each !== null; each = each.parentElement) {
    const { overflowY } = getComputedStyle(each);
    if (overflowY === "auto" || overflowY === "scroll") return each;
  }
  return null;
};

const runAt = (placed: ReadonlyArray<Placed>, offset: number) => {
  let low = 0;
  let high = placed.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((placed[middle]?.start ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
};

const textOffset = (element: Node, node: Node, offset: number) => {
  const range = document.createRange();
  range.setStart(element, 0);
  range.setEnd(node, offset);
  return range.toString().length;
};

const pointAt = (element: Node, offset: number): [Node, number] => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let rest = offset;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const length = (node as Text).length;
    if (rest <= length) return [node, rest];
    rest -= length;
  }
  return [element, element.childNodes.length];
};

const rewrite = (element: HTMLElement, children: Array<Node | string>) => {
  const selection = getSelection();
  const end = (node: Node | null, offset: number) => ({
    node,
    offset,
    kept: node !== null && element.contains(node) ? textOffset(element, node, offset) : undefined,
  });
  const anchor = end(selection?.anchorNode ?? null, selection?.anchorOffset ?? 0);
  const focus = end(selection?.focusNode ?? null, selection?.focusOffset ?? 0);
  element.replaceChildren(...children);
  if (selection === null || (anchor.kept === undefined && focus.kept === undefined)) return;
  const place = ({ node, offset, kept }: typeof anchor): readonly [Node, number] | undefined =>
    kept !== undefined ? pointAt(element, kept) : node === null ? undefined : [node, offset];
  const from = place(anchor);
  const to = place(focus);
  if (from !== undefined && to !== undefined)
    selection.setBaseAndExtent(from[0], from[1], to[0], to[1]);
};

// Colors the pieces of text that the units hold, a unit at a time, while it is near the view of its
// scroller. A piece is the text of one element of the page, and the text of its source is
// tokenized from the top in slices, so that the page gets the main thread back between them.
// Returns the function that stops the work and leaves the page as it is.
export const paint = (
  container: HTMLElement,
  lang: string,
  texts: ReadonlyArray<string>,
  units: ReadonlyArray<PaintUnit>,
) => {
  const sources: Array<Source> = texts.map((text) => ({
    text,
    placed: [],
    slices: undefined,
    at: 0,
  }));
  const open = (source: Source) => {
    source.slices ??= slices(lang, source.text, longestLine);
    return source.slices;
  };
  const first = sources[0];
  if (first === undefined || open(first) === undefined) return () => {};
  const covered = (source: Source) => source.slices?.covered ?? 0;
  const finished = (source: Source) => source.text === "" || (source.slices?.done ?? false);
  const advanceOne = (source: Source, budget: number) => {
    const reading = open(source);
    if (reading === undefined) return;
    const deadline = performance.now() + budget;
    do {
      for (const [part, syntax] of reading.step(slice)) {
        source.placed.push({ syntax, start: source.at, end: source.at + part.length });
        source.at += part.length;
      }
    } while (!reading.done && performance.now() < deadline);
  };
  const states = units.map((unit): State => ({ unit, colored: false }));
  const byElement = new Map(states.map((state) => [state.unit.element, state]));
  const wanted = new Set<State>();
  const lacking = (state: State) =>
    state.unit.pieces.find((piece) => {
      const source = sources[piece.source];
      return source !== undefined && !finished(source) && covered(source) < piece.end;
    });
  const nextSource = () => {
    for (const state of wanted) {
      const piece = state.colored ? undefined : lacking(state);
      const source = piece === undefined ? undefined : sources[piece.source];
      if (source !== undefined) return source;
    }
    return sources.find((source) => !finished(source));
  };
  const advance = (budget: number) => {
    const source = nextSource();
    if (source !== undefined) advanceOne(source, budget);
  };
  const color = (state: State) => {
    state.colored = true;
    for (const { target, source: at, start, end, classes } of state.unit.pieces) {
      const source = sources[at];
      if (source === undefined) continue;
      const parts: Array<Node | string> = [];
      for (let run = runAt(source.placed, start); ; run++) {
        const each = source.placed[run];
        if (each === undefined || each.start >= end) break;
        const piece = source.text.slice(Math.max(start, each.start), Math.min(end, each.end));
        if (each.syntax === undefined) parts.push(piece);
        else {
          const span = document.createElement("span");
          span.className = (classes ?? syntaxClass)[each.syntax] ?? "";
          span.textContent = piece;
          parts.push(span);
        }
      }
      rewrite(target, parts);
    }
  };
  const release = (state: State) => {
    state.colored = false;
    for (const { target, source: at, start, end } of state.unit.pieces)
      rewrite(target, [sources[at]?.text.slice(start, end) ?? ""]);
  };
  const flush = () => {
    for (const state of wanted) if (!state.colored && lacking(state) === undefined) color(state);
  };
  advanceOne(first, firstBudget);
  const scroller = scrollerOf(container);
  const view = scroller?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
  const margin = view.bottom - view.top;
  for (const state of states) {
    const box = state.unit.element.getBoundingClientRect();
    if (box.bottom > view.top - margin && box.top < view.bottom + margin) wanted.add(state);
  }
  flush();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const state = byElement.get(target as HTMLElement);
        if (state === undefined) continue;
        if (isIntersecting) wanted.add(state);
        else {
          wanted.delete(state);
          if (state.colored) release(state);
        }
      }
      flush();
    },
    { root: scroller, rootMargin: "100% 0px" },
  );
  for (const { unit } of states) observer.observe(unit.element);
  let timer = 0;
  const go = () => {
    if (sources.every(finished)) return;
    advance(laterBudget);
    flush();
    timer = window.setTimeout(go, 0);
  };
  timer = window.setTimeout(go, 0);
  return () => {
    clearTimeout(timer);
    for (const { slices: reading } of sources) reading?.dispose();
    observer.disconnect();
  };
};
