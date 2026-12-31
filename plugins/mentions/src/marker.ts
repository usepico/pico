export interface Mention {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly type: string;
  readonly id: string;
}

const kebab = "[a-z0-9]+(?:-[a-z0-9]+)*";
const typePattern = new RegExp(`^${kebab}/${kebab}/${kebab}$`, "u");
const typeChars = /[a-z0-9/-]/u;
const idChars = /[A-Za-z0-9%._~!*'-]/u;
const prefix = "](mention:";
const idKey = "?id=";

const breaks: Readonly<Record<string, string>> = { "\n": "n", "\r": "r" };
const unbroken: Readonly<Record<string, string>> = { n: "\n", r: "\r" };

const isEscapable = (char: string | undefined) =>
  char === "\\" || char === "[" || char === "]" || (char !== undefined && char in unbroken);

const escapedLabel = (label: string) =>
  label.replace(/[\\[\]\r\n]/gu, (char) => `\\${breaks[char] ?? char}`);

const encodedId = (id: string) =>
  encodeURIComponent(id.toWellFormed()).replace(/[()]/gu, (char) => (char === "(" ? "%28" : "%29"));

export const writeMention = ({
  label,
  type,
  id,
}: {
  readonly label: string;
  readonly type: string;
  readonly id: string;
}) => `[@${escapedLabel(label)}${prefix}${type}${idKey}${encodedId(id)})`;

const runEnd = (text: string, from: number, chars: RegExp) => {
  let at = from;
  while (at < text.length && chars.test(text[at] ?? "")) at += 1;
  return at;
};

const decoded = (raw: string) => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
};

interface Scanned {
  readonly found: ReadonlyArray<Mention>;
  readonly tail: { readonly start: number; readonly label: string } | null;
}

// Scans left to right and resumes where a failed candidate stopped, so hostile input such as
// "[@" repeated costs one pass. The tail is a marker that the end of the text cut off.
const scan = (text: string): Scanned => {
  const found: Array<Mention> = [];
  let from = 0;
  for (;;) {
    const start = text.indexOf("[@", from);
    if (start === -1) return { found, tail: null };
    let label = "";
    let at = start + 2;
    let closed = false;
    for (; at < text.length; at += 1) {
      const char = text[at];
      if (char === "]") {
        closed = true;
        break;
      }
      if (char === "[" || char === "\n" || char === "\r") break;
      if (char === "\\" && isEscapable(text[at + 1])) {
        at += 1;
        const escaped = text[at] ?? "";
        label += unbroken[escaped] ?? escaped;
      } else if (char === "\\" && at + 1 === text.length) continue;
      else label += char;
    }
    if (!closed) {
      if (at >= text.length) return { found, tail: { start, label } };
      from = at;
      continue;
    }
    from = at + 1;
    const cut = { found, tail: { start, label } };
    const afterLabel = text.slice(at);
    if (afterLabel.length < prefix.length && prefix.startsWith(afterLabel)) return cut;
    if (!text.startsWith(prefix, at)) continue;
    const typeStart = at + prefix.length;
    const typeEnd = runEnd(text, typeStart, typeChars);
    if (!text.startsWith(idKey, typeEnd)) {
      if (idKey.startsWith(text.slice(typeEnd))) return cut;
      continue;
    }
    const type = text.slice(typeStart, typeEnd);
    if (!typePattern.test(type)) continue;
    const idStart = typeEnd + idKey.length;
    const idEnd = runEnd(text, idStart, idChars);
    if (idEnd === text.length) return cut;
    if (idEnd === idStart || text[idEnd] !== ")") continue;
    const id = decoded(text.slice(idStart, idEnd));
    if (id === undefined) continue;
    found.push({
      start,
      end: idEnd + 1,
      label,
      type,
      id,
    });
    from = idEnd + 1;
  }
};

export const parseMentions = (text: string): ReadonlyArray<Mention> => scan(text).found;

export const namedMentions = (text: string): string => {
  const { found, tail } = scan(text);
  let out = "";
  let at = 0;
  for (const mention of found) {
    out += `${text.slice(at, mention.start)}@${mention.label}`;
    at = mention.end;
  }
  return tail === null ? out + text.slice(at) : `${out}${text.slice(at, tail.start)}@${tail.label}`;
};
