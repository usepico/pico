const encoder = new TextEncoder();
const decoder = new TextDecoder();

const escapes: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  f: 12,
  n: 10,
  r: 13,
  t: 9,
  v: 11,
  "\\": 92,
  '"': 34,
};

// A name in git's C-style quotes, where a byte outside ASCII is an octal escape.
const quoted = (text: string): { readonly name: string; readonly end: number } | undefined => {
  const bytes: Array<number> = [];
  for (let at = 1; at < text.length; at++) {
    const char = text.charAt(at);
    if (char === '"') return { name: decoder.decode(Uint8Array.from(bytes)), end: at + 1 };
    if (char !== "\\") {
      bytes.push(...encoder.encode(String.fromCodePoint(text.codePointAt(at) ?? 0)));
      if ((text.codePointAt(at) ?? 0) > 0xffff) at++;
      continue;
    }
    const octal = /^[0-7]{1,3}/u.exec(text.slice(at + 1))?.[0];
    if (octal !== undefined) {
      bytes.push(Number.parseInt(octal, 8) & 0xff);
      at += octal.length;
    } else {
      bytes.push(escapes[text.charAt(at + 1)] ?? text.charCodeAt(at + 1));
      at++;
    }
  }
  return undefined;
};

// The name that follows --- or +++, rename from and the like: it ends at the tab before a timestamp.
export const nameOf = (text: string) => {
  if (text.startsWith('"')) {
    const found = quoted(text);
    if (found !== undefined) return found.name;
  }
  const tab = text.indexOf("\t");
  return tab === -1 ? text : text.slice(0, tab);
};

const split = (name: string) => /^([^/ ]+)\/(.*)$/su.exec(name) ?? undefined;

// Two names that differ in their first folder alone: that folder is a prefix, such as the one
// of --src-prefix, or of git's mnemonicPrefix (i/ and w/, c/ and o/, 1/ and 2/).
const carries = (old: string, added: string) => {
  const [one, other] = [split(old), split(added)];
  return one !== undefined && other !== undefined && one[2] === other[2] && one[1] !== other[1];
};

// The one-character folders of a plain diff of a/x and b/x are such a prefix.
export const prefixPair = (old: string, added: string) =>
  old.charAt(1) === "/" && added.charAt(1) === "/" && carries(old, added);

export const unprefixed = (name: string) => split(name)?.[2] ?? name;

// A git header line carries a/ and b/ whatever follows them, as a rename does.
const gitPrefixed = (old: string, added: string) =>
  (old.startsWith("a/") && added.startsWith("b/")) || carries(old, added);

// The two names of `diff --git a/x b/x`, which a name with a space leaves ambiguous: git itself
// takes the split where both sides name the same file.
export const gitNames = (rest: string) => {
  const strip = (a: string, b: string) =>
    gitPrefixed(a, b)
      ? {
          a: unprefixed(a),
          b: unprefixed(b),
          prefixed: true,
          exact: unprefixed(a) === unprefixed(b),
        }
      : { a, b, prefixed: false, exact: a === b };
  if (rest.startsWith('"')) {
    const first = quoted(rest);
    if (first === undefined) return undefined;
    const tail = rest.slice(first.end + 1);
    return strip(first.name, nameOf(tail));
  }
  const second = rest.indexOf(' "');
  if (second !== -1) return strip(rest.slice(0, second), nameOf(rest.slice(second + 1)));
  for (let at = rest.indexOf(" "); at !== -1; at = rest.indexOf(" ", at + 1)) {
    const [left, right] = [rest.slice(0, at), rest.slice(at + 1)];
    if (left === right) return { a: left, b: right, prefixed: false, exact: true };
    if (carries(left, right)) return strip(left, right);
  }
  const space = rest.indexOf(" ");
  return space === -1 ? undefined : strip(rest.slice(0, space), rest.slice(space + 1));
};

// Whether a git header line names the two files that a rename, a copy or the --- and +++ lines name,
// each with git's folder git prefixes to a name (a/, i/, or whatever --src-prefix says) or without it.
export const namesFit = (rest: string, from: string, to: string) => {
  const is = (side: string, name: string) => {
    const text = side.startsWith('"') ? (quoted(side)?.name ?? side) : side;
    const tail = (each: string) => each.replace(/^[^/ ]+\//u, "");
    return text === name || tail(text) === name || tail(text) === tail(name);
  };
  for (let at = rest.indexOf(" "); at !== -1; at = rest.indexOf(" ", at + 1))
    if (is(rest.slice(0, at), from) && is(rest.slice(at + 1), to)) return true;
  return false;
};

// Whether a "Binary files X and Y differ" line names the two files of a git header line, which git
// writes with the same names in both.
export const binaryFits = (rest: string, line: string) => {
  for (let at = rest.indexOf(" "); at !== -1; at = rest.indexOf(" ", at + 1))
    if (line === `Binary files ${rest.slice(0, at)} and ${rest.slice(at + 1)} differ`) return true;
  return false;
};
