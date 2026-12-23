import type { Span } from "@usepico/fts/words";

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
// different terms; the earliest of equal windows wins. found is in order of start, so the window
// only moves right: a match leaves it once by its start and enters it once by its end.
const windowStart = (length: number, found: ReadonlyArray<Found>) => {
  const byEnd = found.toSorted((a, b) => a.span[1] - b.span[1]);
  const held = new Set<Found>();
  const left = new Set<Found>();
  const counts = new Map<number, number>();
  let terms = 0;
  const count = (term: number, by: 1 | -1) => {
    const now = (counts.get(term) ?? 0) + by;
    counts.set(term, now);
    if (now === (by === 1 ? 1 : 0)) terms += by;
  };
  let leaving = 0;
  let entering = 0;
  let best = { start: 0, terms: -1 };
  for (const first of found) {
    const start = Math.max(0, Math.min(first.span[0] - lead, length - snippetLength));
    for (let match = found[leaving]; match !== undefined && match.span[0] < start;) {
      left.add(match);
      if (held.delete(match)) count(match.term, -1);
      leaving += 1;
      match = found[leaving];
    }
    for (let match = byEnd[entering]; match !== undefined;) {
      if (match.span[1] > start + snippetLength) break;
      if (!left.has(match)) {
        held.add(match);
        count(match.term, 1);
      }
      entering += 1;
      match = byEnd[entering];
    }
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
  // A match longer than the snippet is marked as far as the snippet shows it.
  const matches = found.flatMap(({ span: [s, e] }) => {
    if (e <= from || s >= to) return [];
    const begin = at.get(Math.max(s, from));
    const finish = at.get(Math.min(e, to));
    return begin === undefined || finish === undefined ? [] : [[begin, finish] as const];
  });
  return { snippet: out, matches };
};
