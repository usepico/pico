import { diagramFences, mapDiagramFences } from "@usepico/mermaid-ui/api";
import * as Effect from "effect/Effect";
import { blocksOf } from "./blocks.ts";

interface Line {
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

// The source line each line of `now` comes from. A line of the longest common subsequence comes from its
// old line; between two such lines, the changed lines pair one for one when both sides have as many.
const origins = (old: ReadonlyArray<string>, now: ReadonlyArray<string>) => {
  const table = Array.from({ length: old.length + 1 }, () =>
    Array.from({ length: now.length + 1 }, () => 0),
  );
  const at = (row: number, col: number) => table[row]?.[col] ?? 0;
  for (let row = old.length - 1; row >= 0; row--)
    for (let col = now.length - 1; col >= 0; col--)
      (table[row] ?? [])[col] =
        old[row] === now[col]
          ? at(row + 1, col + 1) + 1
          : Math.max(at(row + 1, col), at(row, col + 1));
  const anchors: Array<readonly [number, number]> = [[-1, -1]];
  for (let row = 0, col = 0; row < old.length && col < now.length;) {
    if (old[row] === now[col]) anchors.push([row++, col++]);
    else if (at(row + 1, col) >= at(row, col + 1)) row++;
    else col++;
  }
  anchors.push([old.length, now.length]);
  const from = Array.from<number | undefined>({ length: now.length });
  for (const [index, [row, col]] of anchors.entries()) {
    if (index > 0 && col < now.length) from[col] = row;
    const [nextRow, nextCol] = anchors[index + 1] ?? [row, col];
    if (nextRow - row === nextCol - col)
      for (let step = 1; step < nextRow - row; step++) from[col + step] = row + step;
  }
  return from;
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
    const origin = origins(text, written);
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
      const out = written.map((line, at) => {
        const from = origin[at];
        const raw = from === undefined ? undefined : inside[from];
        const old = from === undefined ? undefined : text[from];
        if (raw !== undefined && old === line) return raw;
        const lead =
          raw !== undefined &&
          old !== undefined &&
          old.trim() !== "" &&
          indentOf(old) === indentOf(line) &&
          raw.content.endsWith(old.trimStart())
            ? raw.content.slice(0, raw.content.length - old.trimStart().length)
            : undefined;
        const end = raw?.end ?? "";
        if (lead !== undefined) return { content: lead + line.trimStart(), end };
        return { content: line === "" ? prefix.trimEnd() : prefix + line, end };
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
