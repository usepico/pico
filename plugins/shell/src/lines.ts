import { liveLines, liveWidth } from "./limits.ts";

const escapes =
  // eslint-disable-next-line no-control-regex
  /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/gu;
// eslint-disable-next-line no-control-regex
const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;
const graphemes = new Intl.Segmenter();

const overwritten = (line: string) => {
  const shown: Array<string> = [];
  let column = 0;
  for (const char of line) {
    if (char === "\r") column = 0;
    else shown[column++] = char;
  }
  return shown.join("");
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
  const lines = text
    .replace(escapes, "")
    .replace(controls, "")
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map(overwritten);
  while (lines.length > 0 && lines.at(-1)?.trim() === "") lines.pop();
  return lines.slice(-liveLines).map(within);
};
