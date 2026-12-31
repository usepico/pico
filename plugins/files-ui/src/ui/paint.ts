import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import { highlight, syntaxClass, type Syntax } from "@usepico/highlight";
import styles from "./files.module.css";

const chunkSize = 2048;
const longest = 65536;
const syncLimit = 262144;

interface Chunk {
  readonly element: HTMLSpanElement;
  readonly start: number;
  readonly end: number;
  colored: boolean;
}

const scrollerOf = (node: HTMLElement) => {
  for (let each = node.parentElement; each !== null; each = each.parentElement) {
    const { overflowY } = getComputedStyle(each);
    if (overflowY === "auto" || overflowY === "scroll") return each;
  }
  return null;
};

interface Placed {
  readonly text: string;
  readonly syntax: Syntax | undefined;
  readonly start: number;
}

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

const chunked = (text: string) => {
  const chunks: Array<Chunk> = [];
  for (let start = 0; start < text.length;) {
    const newline =
      start + chunkSize < text.length ? text.indexOf("\n", start + chunkSize - 1) : -1;
    const end = newline === -1 ? text.length : newline + 1;
    const element = document.createElement("span");
    element.className = styles.chunk ?? "";
    element.textContent = text.slice(start, end);
    chunks.push({ element, start, end, colored: false });
    start = end;
  }
  return chunks;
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

const show = (pre: HTMLPreElement, lang: string, text: string) => {
  const runs = highlight(lang, text);
  if (runs === undefined) return () => {};
  const placed: Array<Placed> = [];
  let at = 0;
  for (const [part, syntax] of runs) {
    placed.push({ text: part, syntax, start: at });
    at += part.length;
  }
  const chunks = chunked(text);
  const byElement = new Map(chunks.map((chunk) => [chunk.element, chunk]));
  const color = (chunk: Chunk) => {
    chunk.colored = true;
    const parts: Array<Node | string> = [];
    for (let run = runAt(placed, chunk.start); ; run++) {
      const each = placed[run];
      if (each === undefined || each.start >= chunk.end) break;
      const piece = each.text.slice(
        Math.max(chunk.start, each.start) - each.start,
        chunk.end - each.start,
      );
      if (each.syntax === undefined) parts.push(piece);
      else {
        const span = document.createElement("span");
        span.className = syntaxClass[each.syntax] ?? "";
        span.textContent = piece;
        parts.push(span);
      }
    }
    rewrite(chunk.element, parts);
  };
  const release = (chunk: Chunk) => {
    chunk.colored = false;
    rewrite(chunk.element, [text.slice(chunk.start, chunk.end)]);
  };
  const colorable = (chunk: Chunk) => chunk.end - chunk.start <= longest;
  rewrite(
    pre,
    chunks.map(({ element }) => element),
  );
  const scroller = scrollerOf(pre);
  const view = scroller?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
  const margin = view.bottom - view.top;
  for (const chunk of chunks) {
    const box = chunk.element.getBoundingClientRect();
    if (box.bottom > view.top - margin && box.top < view.bottom + margin && colorable(chunk))
      color(chunk);
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const chunk = byElement.get(target as HTMLSpanElement);
        if (chunk === undefined) continue;
        if (isIntersecting && !chunk.colored && colorable(chunk)) color(chunk);
        else if (!isIntersecting && chunk.colored) release(chunk);
      }
    },
    { root: scroller, rootMargin: "100% 0px" },
  );
  for (const { element } of chunks) observer.observe(element);
  return () => observer.disconnect();
};

// The highlighter takes about 0.2 s for 1 MiB, so a larger text paints plain before it is tokenized.
const paint = (pre: HTMLPreElement, lang: string, text: string) => {
  if (text.length <= syncLimit) return show(pre, lang, text);
  let stop = () => {};
  let timer = 0;
  const frame = requestAnimationFrame(() => {
    timer = window.setTimeout(() => {
      stop = show(pre, lang, text);
    }, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    stop();
  };
};

export const Paint = Mount.make(
  "pico/files-ui/Paint",
  { args: { lang: Schema.String, text: Schema.String } },
  (pre: HTMLPreElement, _first, changes) =>
    Effect.gen(function* () {
      let stop = () => {};
      yield* Effect.addFinalizer(() => Effect.sync(() => stop()));
      yield* changes.pipe(
        Stream.runForEach(({ lang, text }) =>
          Effect.sync(() => {
            stop();
            stop = paint(pre, lang, text);
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.as(Component.noop)),
);
