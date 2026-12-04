import type { Pair } from "./line-diff.ts";

export const spacing = (line: string) => line.replace(/[ \t]+/gu, " ").trim();

export interface Respaced {
  readonly at: number;
  readonly line: string;
}

// toml-patch 3.3.5 realigns the comments of lines it does not change and drops the comment lines above a key it removes.
const merged = (
  old: ReadonlyArray<string>,
  edited: ReadonlyArray<string>,
  pairs: ReadonlyArray<Pair>,
  kept: ReadonlySet<number>,
) => {
  const lines: string[] = [];
  const respaced: Respaced[] = [];
  for (const [before, after] of pairs) {
    if (after === undefined) {
      if (kept.has(before)) lines.push(old[before] ?? "");
      continue;
    }
    const line = edited[after] ?? "";
    const was = before === undefined ? line : (old[before] ?? "");
    if (was !== line) respaced.push({ at: lines.length, line: was });
    lines.push(line);
  }
  return { lines, respaced };
};

export const respacedIn = (lines: ReadonlyArray<string>, group: ReadonlyArray<Respaced>) => {
  const next = [...lines];
  for (const { at, line } of group) next[at] = line;
  return next;
};

const isBlank = (line: string) => line.trim() === "";

const isMatched = (pair: Pair): pair is readonly [number, number] =>
  pair[0] !== undefined && pair[1] !== undefined;

const runsOf = (pairs: ReadonlyArray<Pair>) => {
  const runs: Pair[][] = [];
  for (const pair of pairs) {
    const last = runs.at(-1);
    const first = last?.[0];
    if (last !== undefined && first !== undefined && !isMatched(first) && !isMatched(pair))
      last.push(pair);
    else runs.push([pair]);
  }
  return runs;
};

// toml-patch 3.3.5 adds a key at the end of its table's span, below the blank lines and comments that introduce the next table.
const placed = (
  runs: ReadonlyArray<ReadonlyArray<Pair>>,
  edited: ReadonlyArray<string>,
  quiet: (line: number) => boolean,
  headers: ReadonlySet<number>,
) => {
  const leadsIn = (pair: Pair | undefined) => pair?.[0] !== undefined && quiet(pair[0]);
  const closing: boolean[] = [];
  for (let index = runs.length - 1, closes = true; index >= 0; index--) {
    closing[index] = closes;
    const [pair, more] = runs[index] ?? [];
    const alone = pair !== undefined && more === undefined && isMatched(pair);
    closes = alone && (headers.has(pair[0]) || (closes && quiet(pair[0])));
  }
  const out: Pair[] = [];
  runs.forEach((run, index) => {
    const lines = run.filter(([, after]) => !isBlank(edited[after ?? -1] ?? ""));
    const adds = run.every(([before]) => before === undefined) && lines.length > 0;
    let start = out.length;
    if (adds && closing[index] === true) while (leadsIn(out[start - 1])) start--;
    if (start < out.length) out.splice(start, 0, ...lines);
    else out.push(...run);
  });
  return out;
};

// toml-patch 3.3.5 drops blank lines no change needs to touch, such as those after a table with no keys.
const keptIn = (
  runs: ReadonlyArray<ReadonlyArray<Pair>>,
  comments: ReadonlySet<number>,
  blanks: ReadonlySet<number>,
): ReadonlySet<number> => {
  const kept = new Set(comments);
  for (const run of runs)
    if (run.every(([before, after]) => after === undefined && blanks.has(before)))
      for (const [before] of run) if (before !== undefined) kept.add(before);
  return kept;
};

export const blanksIn = (
  old: ReadonlyArray<string>,
  strings: ReadonlyArray<{ readonly line: number; readonly raw: string }>,
) => {
  const inside = new Set<number>();
  for (const { line, raw } of strings) {
    const breaks = raw.split("\n").length - 1;
    for (let index = 1; index <= breaks; index++) inside.add(line - 1 + index);
  }
  return new Set(
    old.flatMap((text, index) => (isBlank(text) && !inside.has(index) ? [index] : [])),
  );
};

// A table's header line matches itself, so toml-patch's changes stay inside the tables they belong to.
export const anchorsOf = (
  old: ReadonlyArray<string>,
  edited: ReadonlyArray<string>,
  headers: ReadonlySet<number>,
) => {
  const once = (lines: ReadonlyArray<string>) => {
    const seen = new Map<string, number>();
    lines.forEach((line, index) => seen.set(line, seen.has(line) ? -1 : index));
    return seen;
  };
  const inOld = once(old);
  const inEdited = once(edited);
  const fixed: Array<readonly [number, number]> = [];
  for (const header of headers) {
    const line = old[header] ?? "";
    const after = inEdited.get(line) ?? -1;
    if (inOld.get(line) === header && after > (fixed.at(-1)?.[1] ?? -1))
      fixed.push([header, after]);
  }
  return fixed;
};

const finalNewLine = (text: string) => /\r?\n$/u.exec(text)?.[0];

export const newLineOf = (text: string) => /\r?\n/u.exec(text)?.[0] ?? "\n";

export const terminated = (text: string) =>
  text === "" || finalNewLine(text) !== undefined ? text : `${text}${newLineOf(text)}`;

export const endingLike = (old: string, text: string) => {
  const was = finalNewLine(old);
  const now = finalNewLine(text);
  if (old === "") return text;
  if (was !== undefined && now === undefined) return `${text}${was}`;
  if (was === undefined && now !== undefined) return text.slice(0, -now.length);
  return text;
};

export interface OldText {
  readonly lines: ReadonlyArray<string>;
  readonly comments: ReadonlySet<number>;
  readonly blanks: ReadonlySet<number>;
  readonly headers: ReadonlySet<number>;
}

export const mergedLines = (
  old: OldText,
  edited: ReadonlyArray<string>,
  pairs: ReadonlyArray<Pair>,
) => {
  const runs = runsOf(pairs);
  const quiet = (line: number) => old.comments.has(line) || old.blanks.has(line);
  return merged(
    old.lines,
    edited,
    placed(runs, edited, quiet, old.headers),
    keptIn(runs, old.comments, old.blanks),
  );
};
