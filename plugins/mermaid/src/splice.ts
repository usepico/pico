import { isDeepStrictEqual } from "node:util";
import { diagramFences, mapDiagramFences } from "@usepico/mermaid-ui/api";
import { parse } from "@usepico/markdown-ui/parse";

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

const blanked = (source: string) => mapDiagramFences(parse(source), () => "");

// The rest of a line's prefix when a fence's text lines were written behind it: the part before the text.
const prefixBefore = (line: string, text: string) => line.slice(0, line.length - text.length);

const hasFenceMark = (line: string) => /`{3}|~{3}/u.test(line);

// Replaces the diagram fence at `index` (in diagramFences order) of `source` with `after`, keeping every
// other byte, and answers undefined when the result does not read, as markdown-ui parses it, as the same
// blocks with only that fence's text changed to `after`.
export const spliceFence = (source: string, index: number, after: string): string | undefined => {
  const before = diagramFences(parse(source))[index];
  if (before === undefined) return undefined;
  const lines = linesOf(source);
  const text = before.split("\n");
  const count = before === "" ? 0 : text.length;
  const written = after.split("\n");
  const shape = JSON.stringify(blanked(source));
  const reads = (spliced: string) => {
    const fences = diagramFences(parse(spliced));
    return (
      JSON.stringify(blanked(spliced)) === shape &&
      isDeepStrictEqual(
        fences,
        diagramFences(parse(source)).map((each, at) => (at === index ? after : each)),
      )
    );
  };
  for (const [open, opening] of lines.entries()) {
    if (!hasFenceMark(opening.content)) continue;
    const inside = lines.slice(open + 1, open + 1 + count);
    if (inside.length < count || !inside.every((line, at) => line.content.endsWith(text[at] ?? "")))
      continue;
    const firstText = inside.findIndex((line, at) => (text[at] ?? "") !== "");
    const prefix =
      firstText === -1
        ? opening.content.replace(/[^\s>]*(?:`{3,}|~{3,}).*$/u, "").replace(/[^\s>]/gu, " ")
        : prefixBefore(inside[firstText]?.content ?? "", text[firstText] ?? "");
    const between = opening.end === "" ? "\n" : opening.end;
    const lastEnd = count === 0 ? between : (inside.at(-1)?.end ?? "");
    const replacement = written.map(
      (line, at) =>
        `${line === "" ? prefix.trimEnd() : `${prefix}${line}`}${at === written.length - 1 ? lastEnd : between}`,
    );
    const spliced = [
      ...lines.slice(0, open + 1).map((line) => line.content + line.end),
      ...replacement,
      ...lines.slice(open + 1 + count).map((line) => line.content + line.end),
    ].join("");
    if (reads(spliced)) return spliced;
  }
  return undefined;
};
