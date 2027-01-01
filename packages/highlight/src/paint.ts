import { isHighlighted, slices, type Slices, type Syntax } from "./highlight.ts";
import { syntaxClass } from "./syntax.ts";

const slice = 16384;
const firstBudget = 100;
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

interface Job {
  readonly measure: () => void;
  readonly start: (deadline: number) => void;
}

const queued: Array<Job> = [];

const dequeue = (job: Job) => {
  const at = queued.indexOf(job);
  if (at !== -1) queued.splice(at, 1);
};

// The paints queued before a frame run together at the start of its rendering, where reading the
// page costs the layout that the frame needs anyway, and write before it is drawn. A window the
// system does not draw runs no frames, so a timer runs them as well.
const enqueue = (job: Job) => {
  queued.push(job);
  if (queued.length > 1) return;
  const run = () => {
    const jobs = queued.splice(0);
    if (jobs.length === 0) return;
    for (const { measure } of jobs) measure();
    const deadline = performance.now() + firstBudget;
    for (const { start } of jobs) start(deadline);
  };
  requestAnimationFrame(run);
  window.setTimeout(run, 100);
};

// Colors the pieces of text that the units hold, a unit at a time, while it is near the view of its
// scroller. The first pass of a frame tokenizes only what the units near the view lack, for at most
// 100 ms. Past that the frame is drawn plain and the next tick colors it. A source no unit near the
// view needed is never opened; one that was runs on to its end, so a jump far down finds it
// colored. Returns the function that stops the work and leaves the page as it is. Every unit that
// is not near the view goes back to plain text, so a page with a million characters holds spans
// only near the view; a unit is colored only once the text before it is tokenized. A selection and
// the text stay as they are. Use it for text that may run to thousands of lines, such as a file or
// a patch: a short code block, such as a fence in a reply, is cheaper to draw with a span for each
// run of highlight.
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
  if (units.length === 0 || !isHighlighted(lang)) return () => {};
  const covered = (source: Source) => source.slices?.covered ?? 0;
  const finished = (source: Source) => source.text === "" || (source.slices?.done ?? false);
  const advanceOne = (source: Source) => {
    const reading = open(source);
    if (reading === undefined) return;
    for (const [part, syntax] of reading.step(slice)) {
      source.placed.push({ syntax, start: source.at, end: source.at + part.length });
      source.at += part.length;
    }
  };
  const states = units.map((unit): State => ({ unit, colored: false }));
  const byElement = new Map(states.map((state) => [state.unit.element, state]));
  const wanted = new Set<State>();
  const lacking = (state: State) =>
    state.unit.pieces.find((piece) => {
      const source = sources[piece.source];
      return source !== undefined && !finished(source) && covered(source) < piece.end;
    });
  const nextSource = (background: boolean) => {
    for (const state of wanted) {
      const piece = state.colored ? undefined : lacking(state);
      const source = piece === undefined ? undefined : sources[piece.source];
      if (source !== undefined) return source;
    }
    if (!background) return undefined;
    return sources.find((source) => source.slices !== undefined && !finished(source));
  };
  const advance = (deadline: number, background: boolean) => {
    for (
      let source = nextSource(background);
      source !== undefined;
      source = nextSource(background)
    ) {
      advanceOne(source);
      if (performance.now() >= deadline) return;
    }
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
  let scroller: HTMLElement | null = null;
  let observer: IntersectionObserver | undefined;
  let timer = 0;
  const tick = () => {
    timer = 0;
    advance(performance.now() + laterBudget, true);
    flush();
    schedule();
  };
  const schedule = () => {
    if (timer === 0 && nextSource(true) !== undefined) timer = window.setTimeout(tick, 0);
  };
  const measure = () => {
    scroller = scrollerOf(container);
    const view = scroller?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
    const margin = view.bottom - view.top;
    for (const state of states) {
      const box = state.unit.element.getBoundingClientRect();
      if (box.bottom > view.top - margin && box.top < view.bottom + margin) wanted.add(state);
    }
  };
  const start = (deadline: number) => {
    advance(deadline, false);
    flush();
    schedule();
    observer = new IntersectionObserver(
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
        schedule();
      },
      { root: scroller, rootMargin: "100% 0px" },
    );
    for (const { unit } of states) observer.observe(unit.element);
  };
  const job = { measure, start };
  enqueue(job);
  return () => {
    dequeue(job);
    clearTimeout(timer);
    for (const { slices: reading } of sources) reading?.dispose();
    observer?.disconnect();
  };
};
