import type { DiffRow } from "./api.ts";

export type Change = "modified" | "added" | "deleted" | "renamed" | "copied";

export interface PatchFile {
  readonly path: string;
  readonly from?: string;
  readonly change: Change;
  readonly hunks: ReadonlyArray<ReadonlyArray<DiffRow>>;
  readonly notes: ReadonlyArray<string>;
}

export type PatchPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "file"; readonly file: PatchFile };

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
const nameOf = (text: string) => {
  if (text.startsWith('"')) {
    const found = quoted(text);
    if (found !== undefined) return found.name;
  }
  const tab = text.indexOf("\t");
  return tab === -1 ? text : text.slice(0, tab);
};

const unprefixed = (name: string) => (name.charAt(1) === "/" ? name.slice(2) : name);

// git puts a one-character folder before each name: a/ and b/, or with diff.mnemonicPrefix i/ and
// w/, c/ and o/, 1/ and 2/. Two names that differ in that folder alone carry it.
const prefixPair = (old: string, added: string) =>
  (old.startsWith("a/") && added.startsWith("b/")) ||
  (old.charAt(1) === "/" &&
    added.charAt(1) === "/" &&
    old.charAt(0) !== added.charAt(0) &&
    old.slice(2) === added.slice(2));

// The two names of `diff --git a/x b/x`, which a name with a space leaves ambiguous: git itself
// takes the split where both sides name the same file.
const gitNames = (rest: string) => {
  const strip = (a: string, b: string) =>
    prefixPair(a, b) ? { a: a.slice(2), b: b.slice(2), prefixed: true } : { a, b, prefixed: false };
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
    if (left === right) return { a: left, b: right, prefixed: false };
    if (prefixPair(left, right) && left.slice(2) === right.slice(2)) return strip(left, right);
  }
  const space = rest.indexOf(" ");
  return space === -1 ? undefined : strip(rest.slice(0, space), rest.slice(space + 1));
};

const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u;
const gitMeta =
  /^(?:old mode|new mode|deleted file mode|new file mode|copy from|copy to|rename from|rename to|similarity index|dissimilarity index|index) /u;
const binaryFiles = /^Binary files .* differ$/u;
const largest = Number.MAX_SAFE_INTEGER;
const count = (digits: string | undefined, otherwise: number) =>
  digits === undefined ? otherwise : Number(digits);
const noNewline = "\\ No newline at end of file";

const startsHeader = (line: string | undefined, prefix: string) =>
  line !== undefined && line.startsWith(prefix);

interface Found {
  readonly part: PatchPart;
  readonly next: number;
}

// Reads a patch as the files it holds in order, and between them as text whatever it does not
// recognize, such as a commit message, so that every line of the input is shown in one or the
// other.
export const parsePatch = (source: string): ReadonlyArray<PatchPart> => {
  const split = source.split("\n");
  if (split.at(-1) === "") split.pop();
  const crlf = split.length > 1 && split.slice(0, -1).every((line) => line.endsWith("\r"));
  const lines = crlf
    ? split.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line))
    : split;

  const hunkAt = (start: number): { rows: Array<DiffRow>; next: number } | undefined => {
    const header = hunkHeader.exec(lines[start] ?? "");
    if (header === null) return undefined;
    let old = count(header[2], 1);
    let added = count(header[4], 1);
    let oldLine = count(header[1], 0);
    let newLine = count(header[3], 0);
    const rows: Array<DiffRow> = [];
    let at = start + 1;
    let ended = false;
    for (; at < lines.length; at++) {
      const line = lines[at] ?? "";
      const sign = line.charAt(0);
      if (sign === "\\" && ended && line.replace(/\r$/u, "") === noNewline) {
        ended = false;
        continue;
      }
      const text = line.endsWith("\r") ? line.slice(1, -1) : line.slice(1);
      if (sign === "-" && old > 0) {
        rows.push({ sign, line: Math.min(oldLine++, largest), text });
        old--;
        ended = old === 0;
      } else if (sign === "+" && added > 0) {
        rows.push({ sign, line: Math.min(newLine++, largest), text });
        added--;
        ended = added === 0;
      } else if ((sign === " " || line === "") && old > 0 && added > 0) {
        rows.push({ sign: " ", line: Math.min(newLine++, largest), text });
        oldLine++;
        old--;
        added--;
        ended = old === 0 && added === 0;
      } else break;
    }
    const next = rows.at(-1);
    const previous = rows.at(-2);
    if (
      (old > 0 || added > 0) &&
      previous?.sign === "-" &&
      previous.text.startsWith("-- ") &&
      next?.sign === "+" &&
      next.text.startsWith("++ ") &&
      hunkHeader.test(lines[at] ?? "")
    ) {
      rows.length -= 2;
      at -= 2;
    }
    return { rows, next: at };
  };

  const hunksAt = (start: number) => {
    const hunks: Array<Array<DiffRow>> = [];
    let at = start;
    for (let found = hunkAt(at); found !== undefined; found = hunkAt(at)) {
      hunks.push(found.rows);
      at = found.next;
    }
    return { hunks, next: at };
  };

  // The file that starts at `start`, or the next line to try when none does: every line that a
  // header scan passed would end the same way.
  const fileAt = (start: number): Found | number => {
    const first = lines[start] ?? "";
    const git = first.startsWith("diff --git ");
    let at = start;
    const names = git ? gitNames(first.slice("diff --git ".length)) : undefined;
    if (git) at++;
    else {
      while (
        (startsHeader(lines[at], "diff ") &&
          !/^diff --(?:cc|combined|git) /u.test(lines[at] ?? "")) ||
        startsHeader(lines[at], "Index: ") ||
        /^=+$/u.test(lines[at] ?? "")
      )
        at++;
      if (
        !startsHeader(lines[at], "--- ") ||
        !startsHeader(lines[at + 1], "+++ ") ||
        !startsHeader(lines[at + 2], "@@ ")
      )
        return Math.max(at, start + 1);
    }
    const meta = new Map<string, string>();
    let binary = false;
    const afterHeader = at;
    for (; git && at < lines.length; at++) {
      const line = lines[at] ?? "";
      const found = gitMeta.exec(line);
      if (found !== null) meta.set(found[0].trim(), line.slice(found[0].length));
      else if (binaryFiles.test(line)) binary = true;
      else if (line === "GIT binary patch") {
        binary = true;
        at++;
        while (/^(?:literal|delta) \d+$/u.test(lines[at] ?? "")) {
          at++;
          while ((lines[at] ?? "") !== "" && at < lines.length) at++;
          at++;
        }
        at--;
      } else break;
    }
    let oldName: string | undefined;
    let newName: string | undefined;
    if (startsHeader(lines[at], "--- ") && startsHeader(lines[at + 1], "+++ ")) {
      oldName = nameOf((lines[at] ?? "").slice(4));
      newName = nameOf((lines[at + 1] ?? "").slice(4));
      at += 2;
    }
    if (git && at === afterHeader && oldName === undefined) return start + 1;
    const { hunks, next } = hunksAt(at);
    const gitPrefixed = names?.prefixed ?? false;
    const pair = oldName !== undefined && newName !== undefined && prefixPair(oldName, newName);
    const stripBoth = (name: string) => (gitPrefixed || (!git && pair) ? unprefixed(name) : name);
    const renamedFrom = meta.get("rename from") ?? meta.get("copy from");
    const renamedTo = meta.get("rename to") ?? meta.get("copy to");
    const added = meta.has("new file mode") || oldName === "/dev/null";
    const deleted = meta.has("deleted file mode") || newName === "/dev/null";
    const change: Change = meta.has("rename from")
      ? "renamed"
      : meta.has("copy from")
        ? "copied"
        : added
          ? "added"
          : deleted
            ? "deleted"
            : "modified";
    const shown = (name: string | undefined) =>
      name === undefined || name === "/dev/null" ? undefined : name;
    const path =
      (renamedTo === undefined ? undefined : nameOf(renamedTo)) ??
      (deleted
        ? shown(oldName) === undefined
          ? undefined
          : stripBoth(oldName ?? "")
        : shown(newName) === undefined
          ? undefined
          : stripBoth(newName ?? "")) ??
      (deleted ? names?.a : names?.b) ??
      "";
    const named = (name: string | undefined, strip: (name: string) => string) =>
      shown(name) === undefined ? undefined : strip(name ?? "");
    const before = renamedFrom === undefined ? named(oldName, stripBoth) : nameOf(renamedFrom);
    const from = before === path ? undefined : before;
    const notes: Array<string> = [];
    if (binary) notes.push("Binary file");
    const oldMode = meta.get("old mode");
    const newMode = meta.get("new mode");
    if (oldMode !== undefined && newMode !== undefined)
      notes.push(`Mode changed from ${oldMode} to ${newMode}`);
    if (hunks.length === 0 && !binary) {
      if (change === "renamed") notes.unshift("Renamed without changes");
      else if (change === "copied") notes.unshift("Copied without changes");
      else if (change === "added" || change === "deleted") notes.unshift("Empty file");
      else if (notes.length === 0) notes.push("No changes to show");
    }
    return {
      part: {
        kind: "file",
        file: { path, ...(from === undefined ? {} : { from }), change, hunks, notes },
      },
      next,
    };
  };

  const parts: Array<PatchPart> = [];
  let pending: Array<string> = [];
  const flush = () => {
    while (pending.length > 0 && (pending[0] ?? "").trim() === "") pending.shift();
    while (pending.length > 0 && (pending.at(-1) ?? "").trim() === "") pending.pop();
    if (pending.length > 0) parts.push({ kind: "text", text: pending.join("\n") });
    pending = [];
  };
  for (let at = 0; at < lines.length;) {
    const found = fileAt(at);
    if (typeof found === "number") {
      for (let each = at; each < found; each++) pending.push(lines[each] ?? "");
      at = found;
    } else {
      flush();
      parts.push(found.part);
      at = found.next;
    }
  }
  flush();
  return parts.some(({ kind }) => kind === "file") || source === ""
    ? parts
    : [{ kind: "text", text: source }];
};

export const fileText = ({ path, from, hunks, notes }: PatchFile) =>
  [
    from === undefined ? path : `${from} → ${path}`,
    ...hunks.map((hunk) => hunk.map(({ sign, text }) => `${sign}${text}`).join("\n")),
    ...notes,
  ].join("\n\n");
