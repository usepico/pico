import type { DiffRow } from "./api.ts";
import { binaryFits, gitNames, nameOf, namesFit, prefixPair, unprefixed } from "./names.ts";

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

const hunkHeader = /^@@ -(\d{1,15})(?:,(\d{1,15}))? \+(\d{1,15})(?:,(\d{1,15}))? @@/u;
// The extended header lines of git, each in the form git writes it.
const gitMeta =
  /^(?:(old mode|new mode|deleted file mode|new file mode) ([0-7]{6})|(copy from|copy to|rename from|rename to) (.+)|(similarity index|dissimilarity index) (\d{1,3})%|(index) [0-9a-f]{4,}\.\.[0-9a-f]{4,}(?: [0-7]{6})?)$/u;
const binaryFiles = /^Binary files .+ and .+ differ$/u;
const plainDiff = /^diff(?: -\S+(?: [0-9a-f]+)?)+ \S+(?: \S+)?$/u;
const payload = /^[A-Za-z][0-9A-Za-z!#$%&()*+\-;<=>?@^_`{|}~]+$/u;
// A line of a binary patch is a letter for the count of bytes and the base85 of them.
const isPayload = (line = "") => {
  const first = line.charCodeAt(0);
  const bytes = first <= 90 ? first - 64 : first - 70;
  return payload.test(line) && line.length === 1 + Math.ceil(bytes / 4) * 5;
};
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

  const hunkAt = (
    start: number,
  ): { rows: Array<DiffRow>; next: number; incomplete: string | undefined } | undefined => {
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
        rows.push({ sign, line: oldLine++, text });
        old--;
        ended = old === 0;
      } else if (sign === "+" && added > 0) {
        rows.push({ sign, line: newLine++, text });
        added--;
        ended = added === 0;
      } else if ((sign === " " || line === "") && old > 0 && added > 0) {
        rows.push({ sign: " ", line: newLine++, text });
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
    return { rows, next: at, incomplete: old > 0 || added > 0 ? header[0] : undefined };
  };

  const hunksAt = (start: number) => {
    const hunks: Array<Array<DiffRow>> = [];
    const incomplete: Array<string> = [];
    let at = start;
    for (let found = hunkAt(at); found !== undefined; found = hunkAt(at)) {
      hunks.push(found.rows);
      if (found.incomplete !== undefined) incomplete.push(found.incomplete);
      at = found.next;
    }
    return { hunks, incomplete, next: at };
  };

  // The file that starts at `start`, or the next line to try when none does: every line that a
  // header scan passed would end the same way.
  const fileAt = (start: number): Found | number => {
    const first = lines[start] ?? "";
    const git = first.startsWith("diff --git ");
    let at = start;
    const names = git ? gitNames(first.slice("diff --git ".length)) : undefined;
    if (git && names === undefined) return start + 1;
    if (git) at++;
    else {
      while (
        (plainDiff.test(lines[at] ?? "") &&
          !/^diff --(?:cc|combined|git) /u.test(lines[at] ?? "")) ||
        /^Index: \S/u.test(lines[at] ?? "") ||
        /^={7,}$/u.test(lines[at] ?? "")
      )
        at++;
      if (
        !startsHeader(lines[at], "--- ") ||
        !startsHeader(lines[at + 1], "+++ ") ||
        !hunkHeader.test(lines[at + 2] ?? "")
      )
        return Math.max(at, start + 1);
    }
    const meta = new Map<string, string>();
    let binary = false;
    let binaryLine = "";
    let blockRead = false;
    const afterHeader = at;
    for (; git && at < lines.length; at++) {
      const line = lines[at] ?? "";
      const found = gitMeta.exec(line);
      if (found !== null)
        meta.set(found[1] ?? found[3] ?? found[5] ?? found[7] ?? "", found[2] ?? found[4] ?? "");
      else if (binaryFiles.test(line)) {
        binary = true;
        binaryLine = line;
      } else if (line === "GIT binary patch") {
        binary = true;
        at++;
        while (/^(?:literal|delta) \d+$/u.test(lines[at] ?? "")) {
          blockRead ||= lines[at] === "literal 0" || isPayload(lines[at + 1]);
          at++;
          while (isPayload(lines[at])) at++;
          if (lines[at] === "") at++;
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
    const renamedFrom = meta.get("rename from") ?? meta.get("copy from");
    const renamedTo = meta.get("rename to") ?? meta.get("copy to");
    const [fromName, toName] =
      renamedFrom !== undefined && renamedTo !== undefined
        ? [nameOf(renamedFrom), nameOf(renamedTo)]
        : [
            oldName === "/dev/null" ? newName : oldName,
            newName === "/dev/null" ? oldName : newName,
          ];
    if (
      git &&
      names?.exact === false &&
      !(
        fromName !== undefined &&
        toName !== undefined &&
        namesFit(first.slice("diff --git ".length), fromName, toName)
      ) &&
      !blockRead &&
      !binaryFits(first.slice("diff --git ".length), binaryLine)
    )
      return start + 1;
    const { hunks, incomplete, next } = hunksAt(at);
    const gitPrefixed = names?.prefixed ?? false;
    const pair = oldName !== undefined && newName !== undefined && prefixPair(oldName, newName);
    const stripBoth = (name: string) => (gitPrefixed || (!git && pair) ? unprefixed(name) : name);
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
    const was = before ?? (change === "modified" ? names?.a : undefined);
    const from = was === path ? undefined : was;
    const notes: Array<string> = [];
    if (binary) notes.push("Binary file");
    const oldMode = meta.get("old mode");
    const newMode = meta.get("new mode");
    if (oldMode !== undefined && newMode !== undefined)
      notes.push(`Mode changed from ${oldMode} to ${newMode}`);
    for (const header of incomplete) notes.push(`Incomplete hunk: ${header}`);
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
