import * as Effect from "effect/Effect";
import type { Listing } from "./listing.ts";

interface Range {
  readonly from: number;
  readonly to: number;
}

interface Hit {
  readonly inside: string;
  readonly folder: boolean;
  readonly ranges: ReadonlyArray<Range>;
}

interface Found {
  readonly hits: ReadonlyArray<Hit>;
  readonly more: boolean;
}

const sliceMs = 5;
const checkEvery = 256;

// "ς" is the form of "σ" at the end of a word, so both fold to "σ"; the two have one length.
const keyOf = (text: string) => text.normalize("NFC").toLowerCase().replaceAll("ς", "σ");

// A path in matching form. `key` is the NFC, lower-cased text; for a text with other than ASCII
// characters each unit of `key` also records the original characters it came from, so a range found
// in `key` maps back to the text that was given.
interface Folded {
  readonly text: string;
  readonly key: string;
  readonly origin:
    | {
        readonly from: ReadonlyArray<number>;
        readonly to: ReadonlyArray<number>;
        readonly capital: ReadonlyArray<boolean>;
      }
    | undefined;
}

const plain = /^\p{ASCII}*$/u;
// A cluster is what NFC composes: a Hangul syllable written as two or three jamo (or a syllable
// followed by a final jamo), or a character with the marks after it.
const cluster =
  /[\u1100-\u1112][\u1161-\u1175][\u11A8-\u11C2]?\p{M}*|[\uAC00-\uD7A3][\u11A8-\u11C2]?\p{M}*|\P{M}\p{M}*|\p{M}+/gu;

const originOf = (text: string) => {
  const from: Array<number> = [];
  const to: Array<number> = [];
  const capital: Array<boolean> = [];
  for (const match of text.matchAll(cluster)) {
    const length = keyOf(match[0]).length;
    for (let at = 0; at < length; at++) {
      from.push(match.index);
      to.push(match.index + match[0].length);
      capital.push(match[0] !== match[0].toLowerCase());
    }
  }
  return { from, to, capital };
};

// The origin is made when a capital or a range asks for it, which most paths never do.
const fold = (text: string): Folded => {
  if (plain.test(text)) return { text, key: text.toLowerCase(), origin: undefined };
  let origin: Folded["origin"];
  return {
    text,
    key: keyOf(text),
    get origin() {
      origin ??= originOf(text);
      return origin;
    },
  };
};

const isCapital = (folded: Folded, at: number) =>
  folded.origin === undefined
    ? folded.text[at] !== folded.key[at]
    : folded.origin.capital[at] === true;

type Spans = ReadonlyArray<readonly [number, number]>;
type Tier = (word: string, folded: Folded, nameAt: number) => Spans | undefined;

const part = (word: string, key: string, from: number, to: number): Spans | undefined => {
  const at = key.indexOf(word, from);
  return at < 0 || at + word.length > to ? undefined : [[at, at + word.length]];
};

const letters = (word: string, key: string, from: number): Spans | undefined => {
  const spans: Array<readonly [number, number]> = [];
  let at = from;
  for (const char of word) {
    at = key.indexOf(char, at);
    if (at < 0) return undefined;
    spans.push([at, at + char.length]);
    at += char.length;
  }
  return spans;
};

// Letters in order in the name where every run of letters that touch begins at a word start: the
// start of the name, after a space, "-", "_" or ".", or at a capital letter that does not follow one.
const wordStarts: Tier = (word, folded, nameAt) => {
  const { key } = folded;
  const chars = Array.from(word);
  const dead = new Set<number>();
  const startsAt = (at: number) =>
    at === nameAt ||
    " -_.".includes(key[at - 1] ?? "") ||
    (isCapital(folded, at) && !isCapital(folded, at - 1));
  const place = (index: number, from: number): Spans | undefined => {
    const char = chars[index];
    if (char === undefined) return [];
    const id = index * (key.length + 1) + from;
    if (dead.has(id)) return undefined;
    for (let at = key.indexOf(char, from); at >= 0; at = key.indexOf(char, at + 1)) {
      if (!(at === from && index > 0) && !startsAt(at)) continue;
      const rest = place(index + 1, at + char.length);
      if (rest !== undefined) return [[at, at + char.length], ...rest];
    }
    dead.add(id);
    return undefined;
  };
  return place(0, nameAt);
};

// Folders that follow one another, each holding the next piece of a word with "/" in it.
const pieces: Tier = (word, { key }) => {
  const spans: Array<readonly [number, number]> = [];
  let segment = 0;
  for (const piece of word.split("/").filter((each) => each !== "")) {
    for (;;) {
      if (segment > key.length) return undefined;
      const end = key.indexOf("/", segment);
      const stop = end < 0 ? key.length : end;
      const found = key.indexOf(piece, segment);
      const at = found >= 0 && found + piece.length <= stop ? found : -1;
      segment = stop + 1;
      if (at >= 0) {
        spans.push([at, at + piece.length]);
        break;
      }
    }
  }
  return spans.length > 0 ? spans : undefined;
};

// From best to worst; a word's tier is the position of the first that matches. The first set is for
// a word without "/", which matches the name; the second is for a word with "/", which matches
// along the path. A whole name is the shortest prefix match, and the shorter name wins a tie.
const nameTiers: ReadonlyArray<Tier> = [
  (word, { key }, nameAt) =>
    key.startsWith(word, nameAt) ? [[nameAt, nameAt + word.length]] : undefined,
  (word, { key }, nameAt) => part(word, key, nameAt, key.length),
  wordStarts,
  (word, { key }, nameAt) => part(word, key, 0, nameAt),
  (word, { key }, nameAt) => letters(word, key, nameAt),
  (word, { key }) => letters(word, key, 0),
];

const pathTiers: ReadonlyArray<Tier> = [
  (word, { key }) => (key.startsWith(word) ? [[0, word.length]] : undefined),
  (word, { key }) => part(word, key, 0, key.length),
  pieces,
  (word, { key }) => letters(word, key, 0),
];

const inOrder = (word: string, key: string) => {
  let at = 0;
  for (let index = 0; index < word.length; index++) {
    at = key.indexOf(word[index] ?? "", at) + 1;
    if (at === 0) return false;
  }
  return true;
};

const matchWord = (word: string, folded: Folded) => {
  // Every tier needs the word's letters in order along the path, so a path without them is out at once.
  if (!inOrder(word, folded.key)) return undefined;
  const tiers = word.includes("/") ? pathTiers : nameTiers;
  const nameAt = folded.key.lastIndexOf("/") + 1;
  for (let tier = 0; tier < tiers.length; tier++) {
    const spans = tiers[tier]?.(word, folded, nameAt);
    if (spans !== undefined) return { tier, spans };
  }
  return undefined;
};

const rangesOf = (words: ReadonlyArray<string>, folded: Folded) => {
  const spans: Array<readonly [number, number]> = [];
  for (const word of words) spans.push(...(matchWord(word, folded)?.spans ?? []));
  const { origin } = folded;
  const ranges: Array<Range> = [];
  for (const [from, to] of spans.toSorted((x, y) => x[0] - y[0] || x[1] - y[1])) {
    const range = {
      from: origin === undefined ? from : (origin.from[from] ?? from),
      to: origin === undefined ? to : (origin.to[to - 1] ?? to),
    };
    const last = ranges.at(-1);
    if (last !== undefined && range.from <= last.to)
      ranges[ranges.length - 1] = { from: last.from, to: Math.max(last.to, range.to) };
    else ranges.push(range);
  }
  return ranges;
};

interface Candidate {
  readonly at: number;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly name: string;
  readonly path: string;
}

const compare = (x: Candidate, y: Candidate) =>
  x.a - y.a ||
  x.b - y.b ||
  x.c - y.c ||
  (x.name < y.name ? -1 : x.name > y.name ? 1 : 0) ||
  (x.path < y.path ? -1 : x.path > y.path ? 1 : 0);

const depthOf = (path: string) => {
  let depth = 0;
  for (let at = path.indexOf("/"); at >= 0; at = path.indexOf("/", at + 1)) depth += 1;
  return depth;
};

const yieldLoop = Effect.callback<void>((resume) => {
  const timer = setImmediate(() => resume(Effect.void));
  return Effect.sync(() => clearImmediate(timer));
});

export const find = (listing: Listing, query: string, limit: number) =>
  Effect.gen(function* () {
    const words = keyOf(query)
      .split(/\s+/u)
      .filter((word) => word !== "");
    const needed = words.flatMap((word) => Array.from(word)).filter((char) => char !== "/");
    const typed = words.some((word) => word.includes("/"));
    const kept: Array<Candidate> = [];
    let total = 0;
    let sliceStart = performance.now();
    const { paths, folders } = listing;
    for (const [at, path] of paths.entries()) {
      if (at % checkEvery === 0 && performance.now() - sliceStart > sliceMs) {
        yield* yieldLoop;
        sliceStart = performance.now();
      }
      const nameAt = path.lastIndexOf("/") + 1;
      let candidate: Candidate | undefined;
      if (words.length === 0) {
        total += 1;
        if (kept.length < limit || depthOf(path) <= (kept.at(-1)?.a ?? 0))
          candidate = {
            at,
            a: depthOf(path),
            b: folders[at] ? 0 : 1,
            c: 0,
            name: keyOf(path.slice(nameAt)),
            path,
          };
      } else {
        if (!plain.test(path)) {
          const key = keyOf(path);
          if (needed.some((char) => !key.includes(char))) continue;
        }
        const folded = fold(path);
        let sum = 0;
        for (const word of words) {
          const matched = matchWord(word, folded);
          if (matched === undefined) {
            sum = -1;
            break;
          }
          sum += matched.tier;
        }
        if (sum < 0) continue;
        total += 1;
        if (kept.length < limit || sum <= (kept.at(-1)?.a ?? 0)) {
          const long = path.length - nameAt;
          const deep = depthOf(path);
          candidate = typed
            ? { at, a: sum, b: deep, c: long, name: "", path }
            : { at, a: sum, b: long, c: deep, name: "", path };
        }
      }
      if (candidate === undefined) continue;
      let low = 0;
      let high = kept.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        const probe = kept[mid];
        if (probe !== undefined && compare(probe, candidate) <= 0) low = mid + 1;
        else high = mid;
      }
      if (low >= limit) continue;
      kept.splice(low, 0, candidate);
      if (kept.length > limit) kept.pop();
    }
    return {
      hits: kept.map(({ at, path }) => ({
        inside: path,
        folder: folders[at] === true,
        ranges: rangesOf(words, fold(path)),
      })),
      more: total > limit,
    } satisfies Found;
  });
