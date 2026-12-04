import * as Toml from "effect/encoding/Toml";
import * as Result from "effect/Result";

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

// A line with an escape keeps the escapes the user wrote when its text does not change.
const writtenLines = (content: string, newLine: string) =>
  new Map(
    linesOf(content, newLine)
      .slice(0, -1)
      .filter(({ text }) => text.includes("\\"))
      .flatMap(({ text }) => {
        const decoded = decodedLine(text);
        return decoded === undefined ? [] : [[decoded, text] as const];
      }),
  );

// A line break that is not the file's own is written as an escape, which a literal string cannot hold.
export const multilineLike = (raw: string, value: string, newLine: string): string => {
  const [, opener = '"""', after] = /^('''|""")(\r?\n)?/u.exec(raw) ?? [];
  const lines = linesOf(value, newLine);
  const opening = after ?? (lines.length > 1 && lines[0]?.text === "" ? newLine : "");
  const literal =
    !value.includes("'''") && !lines.some(({ text }) => Array.from(text).some(isControl));
  if (opener === "'''" && literal) return `'''${opening}${value}'''`;
  const written =
    opener === '"""'
      ? writtenLines(raw.slice(3 + (after ?? "").length, -3), newLine)
      : new Map<string, string>();
  const body = lines.map(({ text, end }) => `${written.get(text) ?? basicText(text)}${end}`);
  return `"""${opening}${body.join("")}"""`;
};
