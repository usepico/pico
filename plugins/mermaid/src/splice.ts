import { diagramFences, mapDiagramFences } from "@usepico/mermaid-ui/api";
import * as Effect from "effect/Effect";
import { blocksOf } from "./blocks.ts";

interface Line {
  readonly content: string;
  readonly end: string;
}

interface Out {
  readonly content: string;
  readonly end: string;
}

const linesOf = (source: string): ReadonlyArray<Line> =>
  (source.match(/[^\r\n]*(?:\r\n|\r|\n|$)/gu) ?? [])
    .filter((line) => line !== "")
    .map((line) => ({
      content: line.replace(/[\r\n]+$/u, ""),
      end: line.slice(line.search(/[\r\n]|$/u)),
    }));

const blanked = (blocks: Parameters<typeof mapDiagramFences>[0]) =>
  mapDiagramFences(blocks, () => "");

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

const hasFenceMark = (line: string) => /`{3}|~{3}/u.test(line);

// A source line and a text line are the same line when they differ only in what precedes the text:
// the parser takes out container marks and indentation, and turns tabs into spaces.
const bare = (line: string) => line.replace(/^[\s>]*/u, "");

const indentOf = (line: string) => /^\s*/u.exec(line)?.[0] ?? "";

// The lines of `old` that `now` keeps, in order, as pairs of indexes.
const kept = (old: ReadonlyArray<string>, now: ReadonlyArray<string>) => {
  const width = now.length + 1;
  const table: Array<number> = Array.from({ length: (old.length + 1) * width }, () => 0);
  const cell = (i: number, j: number) => table[i * width + j] ?? 0;
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = now.length - 1; j >= 0; j--)
      table[i * width + j] =
        old[i] === now[j] ? cell(i + 1, j + 1) + 1 : Math.max(cell(i + 1, j), cell(i, j + 1));
  const pairs: Array<readonly [number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < old.length && j < now.length) {
    if (old[i] === now[j]) pairs.push([i++, j++] as const);
    else if (cell(i + 1, j) >= cell(i, j + 1)) i++;
    else j++;
  }
  return pairs;
};

// Replaces the diagram fence at `index` (in diagramFences order) of `source` with `after`, keeping every
// other byte, and answers undefined when the result does not read, as markdown-ui parses it, as the same
// blocks with only that fence's text changed to `after`. A line of the text that `after` keeps stays the
// source line byte for byte; a changed line keeps the lead of its source line when its own indentation is
// the same; only the other lines get a lead built from the fence's opening line.
export const spliceFence = (source: string, index: number, after: string) =>
  Effect.gen(function* () {
    const original = yield* blocksOf(source);
    const before = diagramFences(original)[index];
    if (before === undefined) return undefined;
    const lines = linesOf(source);
    const text = before === "" ? [] : before.split("\n");
    const written = after.split("\n");
    const shape = blanked(original);
    const expected = diagramFences(original).map((each, at) => (at === index ? after : each));
    const reads = (spliced: string) =>
      Effect.map(
        blocksOf(spliced),
        (blocks) => same(blanked(blocks), shape) && same(diagramFences(blocks), expected),
      );
    const keeps = new Map<number, number>();
    const paired = new Map<number, number>();
    let i = 0;
    let j = 0;
    for (const [from, to] of [...kept(text, written), [text.length, written.length] as const]) {
      for (; j < to; j++, i++) if (i < from) paired.set(j, i);
      if (to < written.length) keeps.set(to, from);
      i = from + 1;
      j = to + 1;
    }
    for (const [open, opening] of lines.entries()) {
      if (!hasFenceMark(opening.content)) continue;
      const inside = lines.slice(open + 1, open + 1 + text.length);
      if (
        inside.length < text.length ||
        !inside.every((line, at) => bare(line.content) === bare(text[at] ?? ""))
      )
        continue;
      const prefix = opening.content
        .replace(/[^\s>]*(?:`{3,}|~{3,}).*$/u, "")
        .replace(/[^\s>]/gu, " ");
      const between = opening.end === "" ? "\n" : opening.end;
      const lastEnd = text.length === 0 ? between : (inside.at(-1)?.end ?? "");
      const out: Array<Out> = written.map((line, at) => {
        const whole = keeps.get(at);
        if (whole !== undefined) {
          const raw = inside[whole];
          return { content: raw?.content ?? "", end: raw?.end ?? "" };
        }
        const from = paired.get(at);
        const raw = from === undefined ? undefined : inside[from];
        const old = from === undefined ? undefined : text[from];
        const lead =
          raw !== undefined &&
          old?.trim() !== "" &&
          old !== undefined &&
          indentOf(old) === indentOf(line) &&
          raw.content.endsWith(old.trimStart())
            ? raw.content.slice(0, raw.content.length - old.trimStart().length)
            : undefined;
        if (lead !== undefined) return { content: lead + line.trimStart(), end: raw?.end ?? "" };
        return { content: line === "" ? prefix.trimEnd() : prefix + line, end: raw?.end ?? "" };
      });
      const replacement = out.map(
        (line, at) => line.content + (at === out.length - 1 ? lastEnd : line.end || between),
      );
      const spliced = [
        ...lines.slice(0, open + 1).map((line) => line.content + line.end),
        ...replacement,
        ...lines.slice(open + 1 + text.length).map((line) => line.content + line.end),
      ].join("");
      if (yield* reads(spliced)) return spliced;
    }
    return undefined;
  });
