import { inlineText, isLineBreak, isSpace, runEnd } from "./inline.ts";

const isRule = (line: string) => {
  const mark = line.trim()[0];
  if (mark !== "-" && mark !== "*" && mark !== "_") return false;
  let count = 0;
  for (const char of line) {
    if (char === mark) count += 1;
    else if (char !== " " && char !== "\t") return false;
  }
  return count >= 3;
};

const blockMarks = (line: string) => {
  let at = 0;
  let quotes = 0;
  let listed = false;
  let heading = false;
  for (;;) {
    while (line[at] === " " || line[at] === "\t") at += 1;
    const char = line[at];
    const ends = (to: number) => line[to] === undefined || isSpace(line[to]);
    if (char === ">" && line.startsWith(">>> ", at)) break;
    if (char === ">") {
      at += 1;
      quotes += 1;
    } else if (
      char === "#" &&
      runEnd(line, at, "#", at + 7) - at <= 6 &&
      ends(runEnd(line, at, "#", at + 7))
    ) {
      at = runEnd(line, at, "#", at + 7);
      heading = true;
      break;
    } else if ((char === "-" || char === "*" || char === "+") && ends(at + 1)) {
      at += 1;
      listed = true;
    } else {
      let digits = at;
      while (digits < at + 3 && /[0-9]/u.test(line[digits] ?? "")) digits += 1;
      if (digits > at && (line[digits] === "." || line[digits] === ")") && ends(digits + 1)) {
        at = digits + 1;
        listed = true;
      } else break;
    }
  }
  if (listed && /^\[[ xX]\](?:\s|$)/u.test(line.slice(at, at + 4))) at += 4;
  let rest = line.slice(at).trim();
  if (heading) {
    let end = rest.length;
    while (end > 0 && rest[end - 1] === "#") end -= 1;
    if (end === 0) rest = "";
    else if (end < rest.length && isSpace(rest[end - 1])) rest = rest.slice(0, end).trimEnd();
  }
  return { rest, quotes };
};

interface Fence {
  readonly mark: string;
  readonly size: number;
  readonly quotes: number;
}

const unquoted = (line: string, quotes: number) => {
  let at = 0;
  for (let n = 0; n < quotes; n += 1) {
    while (line[at] === " " || line[at] === "\t") at += 1;
    if (line[at] !== ">") break;
    at += 1;
  }
  return line.slice(at);
};

const fenceOf = (rest: string, quotes: number): Fence | undefined => {
  const mark = rest[0];
  if (mark !== "`" && mark !== "~") return undefined;
  const size = runEnd(rest, 0, mark, rest.length);
  if (size < 3 || (mark === "`" && rest.includes("`", size))) return undefined;
  return { mark, size, quotes };
};

const closes = (line: string, fence: Fence) => {
  const trimmed = line.trim();
  return (
    runEnd(trimmed, 0, fence.mark, trimmed.length) >= fence.size &&
    trimmed.replaceAll(fence.mark, "") === ""
  );
};

export const plainLine = (text: string): string => {
  let fence: Fence | undefined;
  let at = 0;
  while (at < text.length) {
    let end = at;
    while (end < text.length && !isLineBreak(text[end])) end += 1;
    const line = text.slice(at, end);
    at = end + 1;
    if (fence !== undefined) {
      const body = unquoted(line, fence.quotes).trim();
      if (closes(body, fence)) fence = undefined;
      else if (body !== "") return body;
      continue;
    }
    if (isRule(line)) continue;
    const { rest, quotes } = blockMarks(line);
    fence = fenceOf(rest, quotes);
    if (fence !== undefined) continue;
    const shown = inlineText(rest);
    if (shown !== "") return shown;
  }
  return "";
};
