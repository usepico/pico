import { liveLines, liveWidth } from "./limits.ts";

const esc = String.fromCharCode(0x1b);
const bell = String.fromCharCode(0x07);
const sequence = new RegExp(
  `${esc}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${bell}${esc}]*(?:${bell}|${esc}\\\\)?|[@-Z\\\\-_])`,
  "y",
);
const eraseLine = new RegExp(`^${esc}\\[([012]?)K$`, "u");
const cutShort = new RegExp(`^${esc}(?:\\[[0-?]*[ -/]*)?$`, "u");
const controlCodes = new Set([
  ...Array.from({ length: 9 }, (_, code) => code),
  0x0b,
  0x0c,
  ...Array.from({ length: 18 }, (_, code) => code + 0x0e),
  0x7f,
]);
const graphemes = new Intl.Segmenter();

type Piece = { readonly text: string } | { readonly erase: 0 | 1 | 2 };

const pieces = function* (text: string): Generator<Piece> {
  let at = 0;
  for (;;) {
    const found = text.indexOf(esc, at);
    if (found < 0) return yield { text: text.slice(at) };
    yield { text: text.slice(at, found) };
    sequence.lastIndex = found;
    const matched = sequence.exec(text)?.[0];
    if (matched !== undefined) {
      const mode = eraseLine.exec(matched)?.[1];
      if (mode !== undefined) yield { erase: Number(mode || "0") as 0 | 1 | 2 };
      at = found + matched.length;
    } else if (cutShort.test(text.slice(found))) return;
    else at = found + 1;
  }
};

const rowsOf = (text: string) => {
  const rows: Array<Array<string | undefined>> = [[]];
  let column = 0;
  const row = () => rows[rows.length - 1] ?? [];
  for (const piece of pieces(text)) {
    if ("erase" in piece) {
      if (piece.erase === 0) rows[rows.length - 1] = row().slice(0, column);
      else if (piece.erase === 1)
        rows[rows.length - 1] = row().map((each, at) => (at <= column ? " " : each));
      else rows[rows.length - 1] = [];
      continue;
    }
    for (const { segment } of graphemes.segment(piece.text)) {
      if (segment === "\n" || segment === "\r\n") {
        rows.push([]);
        column = 0;
      } else if (segment === "\r") column = 0;
      else if (!controlCodes.has(segment.codePointAt(0) ?? 0)) row()[column++] = segment;
    }
  }
  return rows.map((cells) => Array.from(cells, (cell) => cell ?? " ").join(""));
};

const within = (line: string) => {
  let cut = "";
  for (const { segment } of graphemes.segment(line)) {
    if (cut.length + segment.length > liveWidth) break;
    cut += segment;
  }
  return cut;
};

const afterEscape = (text: string) => {
  const found = text.indexOf(esc);
  return found >= 0 ? text.slice(found) : text;
};

const unbroken = (bytes: Uint8Array) => {
  let start = 0;
  while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start++;
  const text = new TextDecoder().decode(bytes.subarray(start));
  const separator = text.search(/[\r\n]/u);
  if (separator < 0) return afterEscape(text);
  const rest = text.slice(separator + 1);
  return rest.trim() === "" ? afterEscape(text.slice(0, separator)) : rest;
};

export const lastLines = (bytes: Uint8Array, fromStart: boolean): ReadonlyArray<string> => {
  const rows = rowsOf(fromStart ? new TextDecoder().decode(bytes) : unbroken(bytes));
  while (rows.length > 0 && rows.at(-1)?.trim() === "") rows.pop();
  return rows.slice(-liveLines).map(within);
};
