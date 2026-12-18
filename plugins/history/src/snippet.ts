import type { Span } from "./words.ts";

export const snippetLength = 160;
const lead = 40;
const snap = 15;

export interface Snippet {
  readonly snippet: string;
  readonly matches: ReadonlyArray<Span>;
}

interface Found {
  readonly span: Span;
  readonly term: number;
}

const inside = (start: number, end: number) => (found: Found) =>
  found.span[0] >= start && found.span[1] <= end;

// The window of snippetLength that starts lead characters before a match and holds the most
// different terms; the earliest of equal windows wins.
const windowStart = (length: number, found: ReadonlyArray<Found>) => {
  const starts = found.length === 0 ? [0] : found.map(({ span }) => span[0] - lead);
  let best = { start: 0, terms: -1 };
  for (const wanted of starts) {
    const start = Math.max(0, Math.min(wanted, length - snippetLength));
    const terms = new Set(found.filter(inside(start, start + snippetLength)).map((f) => f.term))
      .size;
    if (terms > best.terms) best = { start, terms };
  }
  return best.start;
};

const isLowSurrogate = (text: string, at: number) => {
  const code = text.charCodeAt(at);
  return code >= 0xdc00 && code <= 0xdfff;
};

// Moves the window's ends to nearby whitespace, so a cut word does not open or close the snippet,
// without dropping a match the window holds.
const snapped = (text: string, start: number, end: number, kept: ReadonlyArray<Found>) => {
  const first = Math.min(end, ...kept.map(({ span }) => span[0]));
  const last = Math.max(start, ...kept.map(({ span }) => span[1]));
  let from = start;
  if (from > 0) {
    const space = text.slice(from, Math.min(first, from + snap)).search(/\s/u);
    if (space >= 0) from += space;
  }
  let to = end;
  if (to < text.length) {
    const tail = text.slice(Math.max(last, to - snap), to);
    const space = tail.search(/\s\S*$/u);
    if (space >= 0) to = Math.max(last, to - snap) + space;
  }
  if (from > 0 && isLowSurrogate(text, from)) from += 1;
  if (to < text.length && isLowSurrogate(text, to)) to -= 1;
  return { from, to };
};

// The part of text around its best matches, with each run of whitespace as one space, and the
// matches inside it as spans of the snippet; … marks a cut end.
export const snippetOf = (text: string, spans: ReadonlyArray<ReadonlyArray<Span>>): Snippet => {
  const found = spans
    .flatMap((list, term) => list.map((span) => ({ span, term })))
    .toSorted((a, b) => a.span[0] - b.span[0]);
  const start = text.length <= snippetLength ? 0 : windowStart(text.length, found);
  const end = Math.min(text.length, start + snippetLength);
  const { from, to } = snapped(text, start, end, found.filter(inside(start, end)));
  let out = from > 0 ? "…" : "";
  const at = new Map<number, number>();
  let space = false;
  for (let i = from; i < to; i++) {
    const char = text.charAt(i);
    if (/\s/u.test(char)) {
      space = out !== "" && out !== "…";
      continue;
    }
    if (space) out += " ";
    space = false;
    at.set(i, out.length);
    out += char;
    at.set(i + 1, out.length);
  }
  if (to < text.length) out += "…";
  const matches = found.filter(inside(from, to)).flatMap(({ span: [s, e] }) => {
    const begin = at.get(s);
    const finish = at.get(e);
    return begin === undefined || finish === undefined ? [] : [[begin, finish] as const];
  });
  return { snippet: out, matches };
};
