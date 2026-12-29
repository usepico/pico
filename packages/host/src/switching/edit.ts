import * as Toml from "effect/encoding/Toml";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { isTable } from "../pico-toml/pico-toml.ts";

interface Line {
  text: string;
  eol: string;
}

const parse = (text: string): Record<string, unknown> | undefined => {
  const parsed = Toml.parse(text);
  return Result.isSuccess(parsed) ? parsed.success : undefined;
};

const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (Predicate.isDate(a) || Predicate.isDate(b))
    return Predicate.isDate(a) && Predicate.isDate(b) && a.getTime() === b.getTime();
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => same(item, b[index]))
    );
  if (isTable(a) && isTable(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
    );
  }
  return false;
};

const linesOf = (text: string): Line[] => {
  const lines: Line[] = [];
  let at = 0;
  while (at < text.length) {
    const newline = text.indexOf("\n", at);
    if (newline < 0) {
      lines.push({ text: text.slice(at), eol: "" });
      break;
    }
    const crlf = text[newline - 1] === "\r";
    lines.push({ text: text.slice(at, crlf ? newline - 1 : newline), eol: crlf ? "\r\n" : "\n" });
    at = newline + 1;
  }
  return lines;
};

const join = (lines: ReadonlyArray<Line>) => lines.map((line) => line.text + line.eol).join("");

// A line starts a TOML statement, and not a later line of a multi-line string or array, when the lines
// before it parse on their own.
const startsStatement = (lines: ReadonlyArray<Line>, index: number) =>
  index === 0 || parse(join(lines.slice(0, index))) !== undefined;

// The key path a table header names, found by parsing the header alone.
const headerPath = (text: string) => {
  if (!text.trimStart().startsWith("[")) return undefined;
  const parsed = parse(text);
  if (parsed === undefined) return undefined;
  const path: string[] = [];
  let level: Record<string, unknown> = parsed;
  for (let keys = Object.keys(level); keys.length === 1; keys = Object.keys(level)) {
    const key = keys[0] as string;
    path.push(key);
    const next = level[key];
    if (Array.isArray(next)) return { path, array: true };
    if (!isTable(next)) break;
    level = { ...next };
  }
  return { path, array: false };
};

const enabledKey = /^\s*(?:enabled|"enabled"|'enabled')\s*=\s*/u;

// The line with its value replaced and its comment kept, or undefined when its value does not end on it.
const withValue = (text: string, on: boolean): string | undefined => {
  const key = enabledKey.exec(text);
  const whole = parse(text);
  if (key === null || whole === undefined) return undefined;
  const hashes = [...text.matchAll(/#/gu)]
    .map((match) => match.index)
    .filter((at) => at >= key[0].length);
  for (const end of [...hashes, text.length]) {
    const head = text.slice(0, end);
    const parsed = parse(head);
    if (parsed !== undefined && same(parsed, whole))
      return text.slice(0, key[0].length) + String(on) + text.slice(head.trimEnd().length);
  }
  return undefined;
};

const setOne = (text: string, pkg: string, on: boolean): string | undefined => {
  const lines = linesOf(text);
  const eol = lines.find((line) => line.eol !== "")?.eol ?? "\n";
  const head = lines.findIndex((line, index) => {
    const header = headerPath(line.text);
    return (
      header !== undefined &&
      !header.array &&
      header.path.length === 2 &&
      header.path[0] === "plugins" &&
      header.path[1] === pkg &&
      startsStatement(lines, index)
    );
  });
  if (head < 0) {
    const last = lines.at(-1);
    if (last !== undefined && last.eol === "") last.eol = eol;
    if (last !== undefined && last.text.trim() !== "") lines.push({ text: "", eol });
    lines.push({ text: `[plugins.${JSON.stringify(pkg)}]`, eol }, { text: `enabled = ${on}`, eol });
    return join(lines);
  }
  const next = lines.findIndex(
    (line, index) =>
      index > head && line.text.trimStart().startsWith("[") && startsStatement(lines, index),
  );
  const end = next < 0 ? lines.length : next;
  const at = lines.findIndex(
    (line, index) =>
      index > head && index < end && enabledKey.test(line.text) && startsStatement(lines, index),
  );
  if (at >= 0) {
    const line = lines[at] as Line;
    const replaced = withValue(line.text, on);
    if (replaced === undefined) return undefined;
    line.text = replaced;
    return join(lines);
  }
  const header = lines[head] as Line;
  const added = header.eol;
  if (header.eol === "") header.eol = eol;
  lines.splice(head + 1, 0, { text: `enabled = ${on}`, eol: added });
  return join(lines);
};

const withChange = (parsed: Record<string, unknown>, pkg: string, on: boolean) => {
  const plugins = isTable(parsed.plugins) ? parsed.plugins : {};
  const table = isTable(plugins[pkg]) ? plugins[pkg] : {};
  return { ...parsed, plugins: { ...plugins, [pkg]: { ...table, enabled: on } } };
};

// Sets enabled in each package's table of a pico.toml that parses and keeps every other byte. Fails with
// the first package after which the text would say anything but the wanted change.
export const setEnabled = (
  text: string,
  parsedText: Record<string, unknown>,
  changes: Readonly<Record<string, boolean>>,
): Result.Result<string, string> => {
  let current = text;
  let wanted = parsedText;
  for (const [pkg, on] of Object.entries(changes)) {
    const plugins = isTable(wanted.plugins) ? wanted.plugins : {};
    const table = plugins[pkg];
    if (isTable(table) && table.enabled === on) continue;
    wanted = withChange(wanted, pkg, on);
    const edited = setOne(current, pkg, on);
    const read = edited === undefined ? undefined : parse(edited);
    if (edited === undefined || read === undefined || !same(read, wanted)) return Result.fail(pkg);
    current = edited;
  }
  return Result.succeed(current);
};
