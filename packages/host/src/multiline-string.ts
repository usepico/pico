import * as Toml from "effect/encoding/Toml";
import * as Result from "effect/Result";
import { aligned } from "./line-diff.ts";

interface Line {
  readonly text: string;
  readonly end: string;
}

const isControl = (char: string) => {
  const code = char.charCodeAt(0);
  return (code < 0x20 && char !== "\t") || code === 0x7f;
};

const linesOf = (value: string, newLine: string): ReadonlyArray<Line> =>
  value.split(newLine).map((text, index, all) => ({
    text,
    end: index === all.length - 1 ? "" : newLine,
  }));

const escaped = (char: string) => {
  if (char === "\\") return "\\\\";
  if (!isControl(char)) return char;
  return `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
};

const basicText = (text: string) =>
  Array.from(text)
    .map(escaped)
    .join("")
    .replace(/""(?=")/gu, '""\\');

const decodedLine = (line: string): string | undefined => {
  const parsed = Toml.parse(`line = """\n${line}\n"""`);
  if (Result.isFailure(parsed)) return undefined;
  const { line: value } = parsed.success;
  return typeof value === "string" && value.endsWith("\n") ? value.slice(0, -1) : undefined;
};

// A line the user wrote keeps its escapes when it pairs with an unchanged line of the new value.
const spellingsIn = (content: string, lines: ReadonlyArray<Line>, newLine: string) => {
  const written = content.split(newLine);
  const decoded = written.map((text) =>
    text.includes("\\") ? (decodedLine(text) ?? newLine) : text,
  );
  const pairs = aligned(
    decoded,
    lines.map(({ text }) => text),
    [],
  );
  const spellings = new Map<number, string>();
  for (const [before, after] of pairs ?? [])
    if (before !== undefined && after !== undefined) spellings.set(after, written[before] ?? "");
  return spellings;
};

// A line break that is not the file's own is written as an escape, which a literal string cannot hold.
export const multilineLike = (raw: string, value: string, newLine: string): string => {
  const [, opener = '"""', after] = /^('''|""")(\r?\n)?/u.exec(raw) ?? [];
  const lines = linesOf(value, newLine);
  const opening = after ?? (lines.length > 1 && lines[0]?.text === "" ? newLine : "");
  const literal =
    !value.includes("'''") && !lines.some(({ text }) => Array.from(text).some(isControl));
  if (opener === "'''" && literal) return `'''${opening}${value}'''`;
  const spellings =
    opener === '"""'
      ? spellingsIn(raw.slice(3 + (after ?? "").length, -3), lines, newLine)
      : new Map<number, string>();
  const body = lines.map(
    ({ text, end }, index) => `${spellings.get(index) ?? basicText(text)}${end}`,
  );
  return `"""${opening}${body.join("")}"""`;
};
