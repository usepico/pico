import { liveLines, liveWidth } from "./limits.ts";

const esc = String.fromCharCode(0x1b);
const bell = String.fromCharCode(0x07);
const escapes = new RegExp(
  `${esc}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${bell}${esc}]*(?:${bell}|${esc}\\\\)?|[@-Z\\\\-_])`,
  "gu",
);
const eraseLine = new RegExp(`${esc}\\[([012]?)K`, "gu");
const erases = ["\uE000", "\uE001", "\uE002"] as const;
const controlCodes = new Set([
  ...Array.from({ length: 9 }, (_, code) => code),
  0x0b,
  0x0c,
  ...Array.from({ length: 18 }, (_, code) => code + 0x0e),
  0x7f,
]);
const withoutControls = (text: string) =>
  Array.from(text)
    .filter((char) => !controlCodes.has(char.codePointAt(0) ?? 0))
    .join("");
const graphemes = new Intl.Segmenter();

const overwritten = (line: string) => {
  let shown: Array<string> = [];
  let column = 0;
  for (const char of line) {
    if (char === "\r") column = 0;
    else if (char === erases[0]) shown = shown.slice(0, column);
    else if (char === erases[1]) shown = shown.map((each, at) => (at <= column ? " " : each));
    else if (char === erases[2]) shown = [];
    else shown[column++] = char;
  }
  return Array.from(shown, (char) => char ?? " ").join("");
};

const within = (line: string) => {
  let cut = "";
  for (const { segment } of graphemes.segment(line)) {
    if (cut.length + segment.length > liveWidth) break;
    cut += segment;
  }
  return cut;
};

const unbroken = (bytes: Uint8Array) => {
  let start = 0;
  while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start++;
  const text = new TextDecoder().decode(bytes.subarray(start));
  const separator = text.search(/[\r\n]/u);
  if (separator >= 0) return text.slice(separator + 1);
  const escape = text.indexOf("\u001b");
  return escape >= 0 ? text.slice(escape) : text;
};

export const lastLines = (bytes: Uint8Array, fromStart: boolean): ReadonlyArray<string> => {
  const text = fromStart ? new TextDecoder().decode(bytes) : unbroken(bytes);
  const lines = withoutControls(
    text.replace(eraseLine, (_, mode: string) => erases[Number(mode)] ?? "").replace(escapes, ""),
  )
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map(overwritten);
  while (lines.length > 0 && lines.at(-1)?.trim() === "") lines.pop();
  return lines.slice(-liveLines).map(within);
};
