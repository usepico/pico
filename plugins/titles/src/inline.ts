import { parseMentions } from "@usepico/mentions/api";

const longestLine = 20_000;
const deepest = 12;

export const isSpace = (char: string | undefined) => char !== undefined && /\s/u.test(char);
const isWordChar = (char: string | undefined) => char !== undefined && /[A-Za-z0-9]/u.test(char);
const isCodeChar = (char: string | undefined) => isWordChar(char) || char === "_";
const isSlash = (char: string | undefined) => char === "/";
export const isLineBreak = (char: string | undefined) =>
  char === "\n" || char === "\r" || char === "\u2028" || char === "\u2029";

interface Reading {
  steps: number;
  readonly mentions: ReadonlyMap<number, ReturnType<typeof parseMentions>[number]>;
}

const spend = (reading: Reading) => (reading.steps -= 1) >= 0;

export const runEnd = (text: string, from: number, char: string, to: number) => {
  let at = from;
  while (at < to && text[at] === char) at += 1;
  return at;
};

const codeEnd = (text: string, at: number, to: number, reading: Reading) => {
  const open = runEnd(text, at, "`", to);
  const size = open - at;
  let k = open;
  while (k < to) {
    if (!spend(reading)) return undefined;
    if (text[k] !== "`") {
      k += 1;
      continue;
    }
    const close = runEnd(text, k, "`", to);
    if (close - k === size) return { open, close: k, end: close };
    k = close;
  }
  return undefined;
};

const skipEscape = (text: string, at: number, reading: Reading) =>
  text[at] === "\\" && !reading.mentions.has(at + 1) ? at + 2 : at + 1;

interface Link {
  readonly label: readonly [number, number];
  readonly destination: string;
  readonly end: number;
}

const linkAt = (text: string, at: number, to: number, reading: Reading): Link | undefined => {
  let k = at + 1;
  let depth = 1;
  for (; k < to && depth > 0;) {
    if (!spend(reading)) return undefined;
    const char = text[k];
    if (char === "`") {
      const code = codeEnd(text, k, to, reading);
      k = code?.end ?? runEnd(text, k, "`", to);
    } else {
      if (char === "[") depth += 1;
      else if (char === "]") depth -= 1;
      k = skipEscape(text, k, reading);
    }
  }
  if (depth > 0 || text[k] !== "(") return undefined;
  const label: readonly [number, number] = [at + 1, k - 1];
  let p = k + 1;
  while (text[p] === " " || text[p] === "\t") p += 1;
  const start = text[p] === "<" ? p + 1 : p;
  let nesting = 0;
  let stop = start;
  for (; stop < to; stop = skipEscape(text, stop, reading)) {
    if (!spend(reading)) return undefined;
    const char = text[stop];
    if (text[p] === "<") {
      if (char === ">") break;
      if (char === "<" || isLineBreak(char)) return undefined;
    } else if (char === "(") nesting += 1;
    else if (char === ")") {
      if (nesting === 0) break;
      nesting -= 1;
    } else if (isSpace(char)) break;
  }
  const destination = text.slice(start, stop);
  p = text[p] === "<" ? stop + 1 : stop;
  const gap = p;
  while (isSpace(text[p])) p += 1;
  const quote = text[p];
  if (p > gap && (quote === '"' || quote === "'" || quote === "(")) {
    const closer = quote === "(" ? ")" : quote;
    p += 1;
    while (p < to && text[p] !== closer) {
      if (!spend(reading)) return undefined;
      p = skipEscape(text, p, reading);
    }
    p += 1;
    while (isSpace(text[p])) p += 1;
  }
  return text[p] === ")" ? { label, destination, end: p + 1 } : undefined;
};

const partnerAt = (
  text: string,
  from: number,
  to: number,
  mark: string,
  size: number,
  reading: Reading,
) => {
  let k = from;
  while (k < to) {
    if (!spend(reading)) return undefined;
    const char = text[k];
    const mention = char === "[" ? reading.mentions.get(k) : undefined;
    if (mention !== undefined) k = mention.end;
    else if (char === "\\") k += reading.mentions.has(k + 1) ? 1 : 2;
    else if (char === "`") {
      const code = codeEnd(text, k, to, reading);
      k = code?.end ?? runEnd(text, k, "`", to);
    } else if (char === mark) {
      const end = runEnd(text, k, mark, to);
      if (
        end - k === size &&
        !isSpace(text[k - 1]) &&
        !isSlash(text[k - 1]) &&
        !isSlash(text[end]) &&
        !(size === 1 && isWordChar(text[k - 1]) && isWordChar(text[end]))
      )
        return k;
      k = end;
    } else k += 1;
  }
  return undefined;
};

const inline = (
  text: string,
  from: number,
  to: number,
  reading: Reading,
  depth: number,
  label: boolean,
): string => {
  let out = "";
  let at = from;
  while (at < to) {
    const char = text[at] as string;
    const next = text[at + 1];
    const mention = char === "[" ? reading.mentions.get(at) : undefined;
    if (mention !== undefined) {
      out += `@${mention.label.replace(/[\n\r]/gu, " ")}`;
      at = mention.end;
    } else if (char === "\\" && at + 1 < to && !reading.mentions.has(at + 1)) {
      out += label && /[!-/:-@[-`{-~]/u.test(next as string) ? next : `\\${next}`;
      at += 2;
    } else if (char === "`") {
      const code = codeEnd(text, at, to, reading);
      if (code === undefined) {
        const end = runEnd(text, at, "`", to);
        out += text.slice(at, end);
        at = end;
      } else {
        const body = text.slice(code.open, code.close);
        out += /^ .*[^ ].* $/u.test(body) ? body.slice(1, -1) : body;
        at = code.end;
      }
    } else if ((char === "[" || (char === "!" && next === "[")) && depth < deepest) {
      const bracket = char === "[" ? at : at + 1;
      const link = linkAt(text, bracket, to, reading);
      const before = text[at - 1];
      const code =
        char === "[" &&
        link !== undefined &&
        (link.label[0] === link.label[1] || isCodeChar(before) || before === "]" || before === ")");
      if (link === undefined) {
        out += char;
        at += 1;
      } else if (code) {
        out += text.slice(at, link.end);
        at = link.end;
      } else {
        out += inline(text, link.label[0], link.label[1], reading, depth + 1, true);
        at = link.end;
      }
    } else if (char === "<") {
      let k = at + 1;
      while (k < to && text[k] !== ">" && text[k] !== "<" && !isSpace(text[k])) k += 1;
      const body = text.slice(at + 1, k);
      if (
        text[k] === ">" &&
        /^(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:\/\/|mailto:)/u.test(body) &&
        !isWordChar(text[at - 1])
      ) {
        out += body;
        at = k + 1;
      } else {
        out += char;
        at += 1;
      }
    } else if ((char === "*" || char === "~") && depth < deepest) {
      const end = runEnd(text, at, char, to);
      const size = end - at;
      const before = at > from ? text[at - 1] : undefined;
      const after = text[end];
      const opens =
        size <= (char === "*" ? 3 : 2) &&
        (char === "*" || size === 2) &&
        !isSpace(after) &&
        !isWordChar(before) &&
        !isSlash(before) &&
        !isSlash(after) &&
        !(char === "*" && after === ".") &&
        !(before !== undefined && ".)]\\".includes(before));
      let partner = opens ? partnerAt(text, end, to, char, size, reading) : undefined;
      if (partner !== undefined && size === 1 && char === "*") {
        const between = text.slice(end, partner);
        if (!/\s/u.test(between) && (between.includes(".") || /^[-_]/u.test(between)))
          partner = undefined;
        const quote = text[at - 1];
        if (
          partner !== undefined &&
          (quote === "'" || quote === '"') &&
          text[partner + 1] === quote
        )
          partner = undefined;
      }
      if (partner === undefined) {
        out += text.slice(at, end);
        at = end;
      } else {
        out += inline(text, end, partner, reading, depth + 1, label);
        at = partner + size;
      }
    } else {
      out += char;
      at += 1;
    }
  }
  return out;
};

export const inlineText = (rest: string) => {
  const line = (
    rest.length > longestLine ? rest.slice(0, longestLine).replace(/\p{Surrogate}$/u, "") : rest
  ).trimEnd();
  const mentions = new Map(parseMentions(line).map((mention) => [mention.start, mention]));
  return inline(
    line,
    0,
    line.length,
    { steps: 32 * line.length + 10_000, mentions },
    0,
    false,
  ).trim();
};
