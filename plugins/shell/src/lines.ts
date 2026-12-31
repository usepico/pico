import { liveLines, liveWidth } from "./limits.ts";

const esc = String.fromCharCode(0x1b);
const bell = String.fromCharCode(0x07);
const sequence = new RegExp(
  `${esc}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${bell}${esc}]*(?:${bell}|${esc}\\\\)?|[ -/]*[0-Z\\\\^-~])`,
  "y",
);
const eraseLine = new RegExp(`^${esc}\\[([012]?)K$`, "u");
const started = new RegExp(`^${esc}(?:\\[[0-?]*[ -/]*|[ -/]+)?`, "u");
const controlCodes = new Set([
  ...Array.from({ length: 9 }, (_, code) => code),
  0x0b,
  0x0c,
  ...Array.from({ length: 18 }, (_, code) => code + 0x0e),
  0x7f,
]);
const graphemes = new Intl.Segmenter();

type Piece =
  | { readonly text: string }
  | { readonly erase: 0 | 1 | 2 }
  | { readonly cursor: "save" | "restore" };

const pieces = function* (text: string): Generator<Piece> {
  let at = 0;
  for (;;) {
    const found = text.indexOf(esc, at);
    if (found < 0) return yield { text: text.slice(at) };
    yield { text: text.slice(at, found) };
    sequence.lastIndex = found;
    const matched = sequence.exec(text)?.[0];
    if (matched === undefined) at = found + (started.exec(text.slice(found))?.[0].length ?? 1);
    else {
      const mode = eraseLine.exec(matched)?.[1];
      if (mode !== undefined) yield { erase: Number(mode || "0") as 0 | 1 | 2 };
      else if (matched === `${esc}7` || matched === `${esc}[s`) yield { cursor: "save" };
      else if (matched === `${esc}8` || matched === `${esc}[u`) yield { cursor: "restore" };
      at = found + matched.length;
    }
  }
};

// A wide character holds two cells: its text, then "" for its second half.
const rowsOf = (text: string) => {
  const rows: Array<Array<string>> = [[]];
  let row = rows[0] ?? [];
  let column = 0;
  let last = 0;
  let saved = 0;
  const blank = (cell: number) => {
    if (row[cell] === "") row[cell - 1] = " ";
    else if (row[cell + 1] === "") row[cell + 1] = " ";
  };
  for (const piece of pieces(text)) {
    if ("cursor" in piece) {
      if (piece.cursor === "save") saved = column;
      else column = saved;
      continue;
    }
    if ("erase" in piece) {
      if (piece.erase === 0) {
        blank(column);
        row.length = Math.min(row.length, column);
      } else if (piece.erase === 1) {
        blank(column);
        for (let cell = 0; cell <= column && cell < row.length; cell++) row[cell] = " ";
      } else row.length = 0;
      continue;
    }
    for (const { segment } of graphemes.segment(piece.text)) {
      if (segment === "\n" || segment === "\r\n") {
        row = [];
        rows.push(row);
        column = 0;
        last = 0;
        saved = 0;
      } else if (segment === "\r") column = 0;
      else if (segment === "\t") column = (Math.floor(column / 8) + 1) * 8;
      else if (!controlCodes.has(segment.codePointAt(0) ?? 0)) {
        const width = Bun.stringWidth(segment);
        if (width === 0) {
          if (column > 0) row[last] = `${row[last] ?? ""}${segment}`;
          continue;
        }
        for (let cell = column; cell < column + width; cell++) blank(cell);
        while (row.length < column) row.push(" ");
        row[column] = segment;
        if (width === 2) row[column + 1] = "";
        last = column;
        column += width;
      }
    }
  }
  return rows.map((cells) => cells.join(""));
};

const within = (line: string) => {
  let cut = "";
  for (const { segment } of graphemes.segment(line)) {
    if (cut.length + segment.length > liveWidth) break;
    cut += segment;
  }
  return cut;
};

const withoutEscapeTail = (text: string) =>
  text.startsWith(esc) ? text : text.replace(/^[0-?]*[ -/]*[@-~]/u, "");

const unbroken = (bytes: Uint8Array) => {
  let start = 0;
  while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start++;
  const text = new TextDecoder().decode(bytes.subarray(start));
  const separator = text.search(/[\r\n]/u);
  if (separator < 0) return withoutEscapeTail(text);
  const rest = text.slice(separator + 1);
  return rest.trim() === "" ? withoutEscapeTail(text.slice(0, separator)) : rest;
};

export const lastLines = (bytes: Uint8Array, fromStart: boolean): ReadonlyArray<string> => {
  const rows = rowsOf(fromStart ? new TextDecoder().decode(bytes) : unbroken(bytes));
  while (rows.length > 0 && rows.at(-1)?.trim() === "") rows.pop();
  return rows.slice(-liveLines).map(within);
};
