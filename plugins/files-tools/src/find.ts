import * as Effect from "effect/Effect";
import type { Listing } from "./listing.ts";

export interface Range {
  readonly from: number;
  readonly to: number;
}

export interface Hit {
  readonly inside: string;
  readonly folder: boolean;
  readonly ranges: ReadonlyArray<Range>;
}

export interface Found {
  readonly hits: ReadonlyArray<Hit>;
  readonly more: boolean;
}

const sliceMs = 5;
const checkEvery = 256;

const keyOf = (path: string) => path.normalize("NFC").toLowerCase();

const isSubsequence = (word: string, text: string, from: number) => {
  let at = from;
  for (const char of word) {
    at = text.indexOf(char, at);
    if (at < 0) return false;
    at += char.length;
  }
  return true;
};

// 0 whole name or whole path, 1 prefix, 2 contains, 3 subsequence of the name, 4 subsequence of the
// folders and name; -1 no match. A word with "/" is matched along the path and has no tier 3.
const tierOf = (word: string, key: string, nameAt: number) => {
  if (word.includes("/")) {
    if (key === word) return 0;
    if (key.startsWith(word)) return 1;
    if (key.includes(word)) return 2;
    return isSubsequence(word, key, 0) ? 3 : -1;
  }
  const length = key.length - nameAt;
  if (length === word.length && key.startsWith(word, nameAt)) return 0;
  if (key.startsWith(word, nameAt)) return 1;
  if (key.indexOf(word, nameAt) >= 0) return 2;
  if (isSubsequence(word, key, nameAt)) return 3;
  return isSubsequence(word, key, 0) ? 4 : -1;
};

const merged = (ranges: Array<Range>) => {
  const out: Array<Range> = [];
  for (const range of ranges.toSorted((a, b) => a.from - b.from || a.to - b.to)) {
    const last = out.at(-1);
    if (last !== undefined && range.from <= last.to) out[out.length - 1] = { from: last.from, to: Math.max(last.to, range.to) };
    else out.push(range);
  }
  return out;
};

const subsequenceRanges = (word: string, key: string, from: number) => {
  const ranges: Array<Range> = [];
  let at = from;
  for (const char of word) {
    at = key.indexOf(char, at);
    ranges.push({ from: at, to: at + char.length });
    at += char.length;
  }
  return ranges;
};

const rangesOf = (words: ReadonlyArray<string>, path: string) => {
  const key = keyOf(path);
  if (key.length !== path.length) return [];
  const nameAt = key.lastIndexOf("/") + 1;
  const ranges: Array<Range> = [];
  for (const word of words) {
    const tier = tierOf(word, key, nameAt);
    const along = word.includes("/");
    const start = along ? key.indexOf(word) : key.indexOf(word, nameAt);
    if (tier >= 0 && tier <= 2) ranges.push({ from: start, to: start + word.length });
    else if (tier === 3) ranges.push(...subsequenceRanges(word, key, along ? 0 : nameAt));
    else if (tier === 4) ranges.push(...subsequenceRanges(word, key, 0));
  }
  return merged(ranges);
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
    const words = keyOf(query).split(/\s+/u).filter((word) => word !== "");
    const kept: Array<Candidate> = [];
    let total = 0;
    let sliceStart = performance.now();
    const { paths, folders } = listing;
    for (let at = 0; at < paths.length; at++) {
      if (at % checkEvery === 0 && performance.now() - sliceStart > sliceMs) {
        yield* yieldLoop;
        sliceStart = performance.now();
      }
      const path = paths[at]!;
      const nameAt = path.lastIndexOf("/") + 1;
      let candidate: Candidate | undefined;
      if (words.length === 0) {
        total += 1;
        if (kept.length < limit || depthOf(path) <= kept[kept.length - 1]!.a)
          candidate = {
            at,
            a: depthOf(path),
            b: folders[at] ? 0 : 1,
            c: 0,
            name: keyOf(path.slice(nameAt)),
            path,
          };
      } else {
        const key = keyOf(path);
        let worst = 0;
        for (const word of words) {
          const tier = tierOf(word, key, key.lastIndexOf("/") + 1);
          if (tier < 0) {
            worst = -1;
            break;
          }
          worst = Math.max(worst, tier);
        }
        if (worst < 0) continue;
        total += 1;
        const last = kept[kept.length - 1];
        if (kept.length < limit || worst <= last!.a)
          candidate = { at, a: worst, b: path.length - nameAt, c: depthOf(path), name: "", path };
      }
      if (candidate === undefined) continue;
      let low = 0;
      let high = kept.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (compare(kept[mid]!, candidate) <= 0) low = mid + 1;
        else high = mid;
      }
      if (low >= limit) continue;
      kept.splice(low, 0, candidate);
      if (kept.length > limit) kept.pop();
    }
    return {
      hits: kept.map(({ at, path }) => ({
        inside: path,
        folder: folders[at]!,
        ranges: rangesOf(words, path),
      })),
      more: total > limit,
    } satisfies Found;
  });
