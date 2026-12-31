import { describe, expect, it } from "vitest";
import { formatPatch, harborPatch } from "../test/patches.ts";
import { type PatchFile, type PatchPart, fileText, parsePatch } from "./patch.ts";

const files = (parts: ReadonlyArray<PatchPart>) =>
  parts.flatMap((part) => (part.kind === "file" ? [part.file] : []));
const texts = (parts: ReadonlyArray<PatchPart>) =>
  parts.flatMap((part) => (part.kind === "text" ? [part.text] : []));
const rows = (file: PatchFile | undefined) =>
  (file?.hunks ?? []).map((hunk) => hunk.map(({ sign, line, text }) => `${sign}${line}|${text}`));
const only = (source: string) => {
  const [file, ...more] = files(parsePatch(source));
  expect(more).toStrictEqual([]);
  return file;
};

const git = (name: string, hunk = "@@ -1 +1 @@\n-a\n+b\n") =>
  `diff --git a/${name} b/${name}\nindex 1111111..2222222 100644\n--- a/${name}\n+++ b/${name}\n${hunk}`;

describe("parsePatch of git output", () => {
  it("reads a git diff as one file per change, with its path, its kind of change and rows numbered by the hunks", () => {
    const parts = parsePatch(harborPatch);
    expect(texts(parts)).toStrictEqual([]);
    expect(
      files(parts).map(({ path, from, change, notes }) => ({ path, from, change, notes })),
    ).toStrictEqual([
      { path: "assets/logo.png", from: undefined, change: "modified", notes: ["Binary file"] },
      { path: "src/crane.ts", from: undefined, change: "added", notes: [] },
      { path: "src/dock.ts", from: undefined, change: "modified", notes: [] },
      { path: "src/gone.ts", from: undefined, change: "deleted", notes: [] },
      { path: "src/quay.ts", from: "src/pier.ts", change: "renamed", notes: [] },
    ]);
    const [, crane, dock, gone, quay] = files(parts);
    expect(rows(crane)).toStrictEqual([["+1|export const crane = true;"]]);
    expect(rows(gone)).toStrictEqual([["-1|old file"]]);
    expect(rows(dock)).toStrictEqual([
      [
        "-1|export const berths = 12;",
        '-2|export const tide = "high";',
        "+1|export const berths = 14;",
        '+2|export const tide = "low";',
        " 3|",
        " 4|export function dock(name: string) {",
        " 5|  return `${name} docked`;",
      ],
    ]);
    expect(rows(quay)).toStrictEqual([
      [" 2|two", " 3|three", " 4|four", "-5|five", "+5|FIVE", " 6|six", " 7|seven", " 8|nine"],
    ]);
  });

  it("shows the message and diffstat of each commit of git format-patch as text between the files, and the signature that ends a mail as text and not as a removed line", () => {
    const parts = parsePatch(formatPatch);
    const shown = texts(parts);
    expect(shown).toHaveLength(3);
    expect(shown[0]).toContain("Subject: [PATCH 1/2] Rename pier to quay");
    expect(shown[0]).toContain("5 files changed, 4 insertions(+), 4 deletions(-)");
    expect(shown[1]).toMatch(/^-- \n2\.43\.0\n\n\nFrom [0-9a-f]+ /u);
    expect(shown[1]).toContain("Subject: [PATCH 2/2] Note the tide");
    expect(shown[2]).toBe("-- \n2.43.0");
    expect(files(parts).map(({ path }) => path)).toStrictEqual([
      "assets/logo.png",
      "src/crane.ts",
      "src/dock.ts",
      "src/gone.ts",
      "src/quay.ts",
      "src/dock.ts",
    ]);
    expect(
      files(parts)
        .at(-1)
        ?.hunks.flat()
        .filter(({ sign }) => sign === "+")
        .map(({ text }) => text),
    ).toStrictEqual(["  // tide"]);
    expect(
      files(parts)
        .flatMap(({ hunks }) => hunks.flat())
        .map(({ text }) => text),
    ).not.toContain("- ");
  });

  it("reads git log -p and git show output with the commit lines as text", () => {
    const log = `commit 1111111111111111111111111111111111111111\nAuthor: Mara Quay <mara@example.test>\nDate:   Mon Jan 5 10:00:00 2026 +0000\n\n    Retune the berths\n\n${git("a.ts")}\ncommit 2222222222222222222222222222222222222222\nAuthor: Mara Quay <mara@example.test>\n\n    Second\n\n${git("b.ts")}`;
    const parts = parsePatch(log);
    expect(texts(parts)).toHaveLength(2);
    expect(texts(parts)[1]).toContain("commit 2222");
    expect(files(parts).map(({ path }) => path)).toStrictEqual(["a.ts", "b.ts"]);
  });

  it("does not show the no newline marker as a line", () => {
    const file = only(
      git(
        "a.ts",
        "@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file\n",
      ),
    );
    expect(rows(file)).toStrictEqual([["-1|a", "+1|b"]]);
  });

  it("shows a line that starts with a backslash and is not the no newline marker, and takes the marker only after the row that ends a side", () => {
    const parts = parsePatch(
      git("a.ts", "@@ -1 +1 @@\n-old\n\\ IMPORTANT unparsed annotation\n+new\n"),
    );
    expect(rows(files(parts)[0])).toStrictEqual([["-1|old"]]);
    expect(texts(parts)).toStrictEqual(["\\ IMPORTANT unparsed annotation\n+new"]);
    const early = parsePatch(
      git("a.ts", "@@ -1,2 +1 @@\n-a\n\\ No newline at end of file\n-b\n+c\n"),
    );
    expect(texts(early)).toStrictEqual(["\\ No newline at end of file\n-b\n+c"]);
    const twice = parsePatch(
      git(
        "a.ts",
        "@@ -1 +1 @@\n-a\n\\ No newline at end of file\n\\ No newline at end of file\n+b\n",
      ),
    );
    expect(texts(twice)).toStrictEqual(["\\ No newline at end of file\n+b"]);
  });

  it("starts a git file at a header only when a line git writes after it follows, and shows the words of a sentence that starts with diff --git", () => {
    const sentence = "diff --git is a command that compares two things\nit also reads trees\n";
    expect(parsePatch(sentence)).toStrictEqual([{ kind: "text", text: sentence }]);
    const cut = parsePatch(`${git("a.ts")}diff --git a/b b/b\n`);
    expect(files(cut).map(({ path }) => path)).toStrictEqual(["a.ts"]);
    expect(texts(cut)).toStrictEqual(["diff --git a/b b/b"]);
    const between = parsePatch(`${git("a.ts")}diff --git is fun\n${git("b.ts")}`);
    expect(files(between).map(({ path }) => path)).toStrictEqual(["a.ts", "b.ts"]);
    expect(texts(between)).toStrictEqual(["diff --git is fun"]);
  });

  it("shows the old name of a plain diff of two differently named files, as for a rename, and keeps the kind of change", () => {
    const file = only(
      "diff -ru dirA/x.conf dirB/x.conf\n--- dirA/x.conf\t2026-01-05 10:00:00\n+++ dirB/x.conf\t2026-01-05 10:01:00\n@@ -1 +1 @@\n-a\n+b\n",
    );
    expect([file?.from, file?.path, file?.change]).toStrictEqual([
      "dirA/x.conf",
      "dirB/x.conf",
      "modified",
    ]);
    expect(only(git("a.ts"))?.from).toBeUndefined();
  });

  it("ends a hunk whose counts are too high before the --- and +++ lines of the next file", () => {
    const parts = parsePatch(
      "--- a/x\n+++ b/x\n@@ -1,5 +1,5 @@\n-a\n+b\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-c\n+d\n",
    );
    expect(
      files(parts).map(({ path, hunks }) => [path, hunks.flat().map(({ text }) => text)]),
    ).toStrictEqual([
      ["x", ["a", "b"]],
      ["y", ["c", "d"]],
    ]);
    const kept = parsePatch(git("a.ts", "@@ -1,5 +1,5 @@\n-a\n+b\n@@ -20 +20 @@\n-c\n+d\n"));
    expect(rows(files(kept)[0])).toStrictEqual([
      ["-1|a", "+1|b"],
      ["-20|c", "+20|d"],
    ]);
    const halfOne = parsePatch(git("a.ts", "@@ -1,5 +1,5 @@\n-a\n+++ y\n@@ -20 +20 @@\n-c\n+d\n"));
    expect(rows(files(halfOne)[0])?.[0]).toStrictEqual(["-1|a", "+1|++ y"]);
    const halfTwo = parsePatch(git("a.ts", "@@ -1,5 +1,5 @@\n--- x\n+b\n@@ -20 +20 @@\n-c\n+d\n"));
    expect(rows(files(halfTwo)[0])?.[0]).toStrictEqual(["-1|-- x", "+1|b"]);
    const met = parsePatch(git("a.ts", "@@ -1 +1 @@\n--- x\n+++ y\n@@ -5 +5 @@\n-c\n+d\n"));
    expect(rows(files(met)[0])).toStrictEqual([
      ["-1|-- x", "+1|++ y"],
      ["-5|c", "+5|d"],
    ]);
  });

  it("scans fifty thousand Index: lines in linear time", () => {
    const source = "Index: x\n".repeat(50_000);
    const started = performance.now();
    expect(parsePatch(source)).toStrictEqual([{ kind: "text", text: source }]);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("keeps lines of code that start with --- or +++ inside a hunk, and ends the hunk by its counts", () => {
    const file = only(git("a.md", "@@ -1,2 +1,2 @@\n--- old\n+++ new\n x\n"));
    expect(rows(file)).toStrictEqual([["-1|-- old", "+1|++ new", " 2|x"]]);
    const two = parsePatch(
      `${git("a.md", "@@ -1 +1 @@\n-a\n+b\n")}--- a/next.md\n+++ b/next.md\n@@ -1 +1 @@\n-c\n+d\n`,
    );
    expect(files(two).map(({ path }) => path)).toStrictEqual(["a.md", "next.md"]);
  });

  it("keeps tabs and drops the carriage return of a CRLF file, and reads a patch whose own lines end in CRLF", () => {
    const crlf = only(git("a.txt", "@@ -1,2 +1,2 @@\n a\tb\r\n-c\r\n+d\r\n"));
    expect(rows(crlf)).toStrictEqual([[" 1|a\tb", "-2|c", "+2|d"]]);
    const all = git("a.txt", "@@ -1 +1 @@\n-c\n+d\n").replaceAll("\n", "\r\n");
    const file = only(all);
    expect([file?.path, ...rows(file).flat()]).toStrictEqual(["a.txt", "-1|c", "+1|d"]);
  });

  it("reads a quoted name with octal escapes, a name with spaces and a trailing tab, and a diff made without a/ and b/ prefixes", () => {
    const quoted = parsePatch(
      'diff --git "a/n\\303\\251.txt" "b/n\\303\\251.txt"\nindex 1111111..2222222 100644\n--- "a/n\\303\\251.txt"\n+++ "b/n\\303\\251.txt"\n@@ -1 +1 @@\n-a\n+b\n',
    );
    expect(files(quoted).map(({ path }) => path)).toStrictEqual(["né.txt"]);
    const spaced = parsePatch(
      "diff --git a/my file.txt b/my file.txt\nindex 1111111..2222222 100644\n--- a/my file.txt\t\n+++ b/my file.txt\t\n@@ -1 +1 @@\n-a\n+b\n",
    );
    expect(files(spaced).map(({ path }) => path)).toStrictEqual(["my file.txt"]);
    const modeOnly = parsePatch(
      "diff --git a/my file.txt b/my file.txt\nold mode 100644\nnew mode 100755\n",
    );
    expect(files(modeOnly).map(({ path }) => path)).toStrictEqual(["my file.txt"]);
    const bareSpaced = parsePatch(
      "diff --git my file.txt my file.txt\nold mode 100644\nnew mode 100755\n",
    );
    expect(files(bareSpaced).map(({ path }) => path)).toStrictEqual(["my file.txt"]);
    const bare = parsePatch(
      "diff --git src/a.ts src/a.ts\nindex 1111111..2222222 100644\n--- src/a.ts\n+++ src/a.ts\n@@ -1 +1 @@\n-a\n+b\n" +
        "diff --git a/x b/x\nnew file mode 100644\nindex 0000000..3333333\n--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n+c\n",
    );
    expect(files(bare).map(({ path, change }) => [path, change])).toStrictEqual([
      ["src/a.ts", "modified"],
      ["x", "added"],
    ]);
  });

  it("says what changed in a file with no lines changed: a mode, a copy, an empty file, a rename", () => {
    const parts = files(
      parsePatch(
        [
          "diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n",
          "diff --git a/a.ts b/b.ts\nsimilarity index 100%\ncopy from a.ts\ncopy to b.ts\n",
          "diff --git a/e.txt b/e.txt\nnew file mode 100644\nindex 0000000..e69de29\n",
          "diff --git a/o.ts b/p.ts\nsimilarity index 100%\nrename from o.ts\nrename to p.ts\n",
        ].join(""),
      ),
    );
    expect(parts.map(({ path, from, change, notes }) => [path, from, change, notes])).toStrictEqual(
      [
        ["run.sh", undefined, "modified", ["Mode changed from 100644 to 100755"]],
        ["b.ts", "a.ts", "copied", ["Copied without changes"]],
        ["e.txt", undefined, "added", ["Empty file"]],
        ["p.ts", "o.ts", "renamed", ["Renamed without changes"]],
      ],
    );
  });

  it("reads a binary file with a git binary patch, new or deleted, as one note, and keeps the text after it", () => {
    const parts = parsePatch(
      "diff --git a/x.bin b/x.bin\nnew file mode 100644\nindex 0000000..1111111\nGIT binary patch\nliteral 3\nCabcde\n\nliteral 0\nHcmV?d00001\n\nthanks\ndiff --git a/y.bin b/y.bin\ndeleted file mode 100644\nindex 1111111..0000000\nBinary files a/y.bin and /dev/null differ\n",
    );
    expect(files(parts).map(({ path, change, notes }) => [path, change, notes])).toStrictEqual([
      ["x.bin", "added", ["Binary file"]],
      ["y.bin", "deleted", ["Binary file"]],
    ]);
    expect(texts(parts)).toStrictEqual(["thanks"]);
  });
});

describe("fileText", () => {
  it("writes a file as text with its names, the rows of each hunk with their signs, and its notes", () => {
    const file = files(parsePatch(harborPatch)).find(({ path }) => path === "src/dock.ts");
    const [moved] = files(parsePatch(harborPatch)).filter(({ from }) => from !== undefined);
    expect(fileText(file as PatchFile)).toBe(
      'src/dock.ts\n\n-export const berths = 12;\n-export const tide = "high";\n+export const berths = 14;\n+export const tide = "low";\n \n export function dock(name: string) {\n   return `${name} docked`;',
    );
    expect(fileText(moved as PatchFile).split("\n")[0]).toBe("src/pier.ts → src/quay.ts");
    expect(fileText(files(parsePatch(harborPatch))[0] as PatchFile)).toBe(
      "assets/logo.png\n\nBinary file",
    );
  });
});

describe("parsePatch of other diffs", () => {
  it("keeps a real one-character folder that both names share, and drops it only when it is the only difference", () => {
    const folder = parsePatch("--- a/x.ts\n+++ a/x.ts\n@@ -1 +1 @@\n-a\n+b\n");
    expect(files(folder).map(({ path, from }) => [path, from])).toStrictEqual([
      ["a/x.ts", undefined],
    ]);
    const other = parsePatch("--- p/x.ts\n+++ q/x.ts\n@@ -1 +1 @@\n-a\n+b\n");
    expect(files(other).map(({ path, from }) => [path, from])).toStrictEqual([["x.ts", undefined]]);
    const renamed = parsePatch("--- p/x.ts\n+++ q/y.ts\n@@ -1 +1 @@\n-a\n+b\n");
    expect(files(renamed).map(({ path, from }) => [path, from])).toStrictEqual([
      ["q/y.ts", "p/x.ts"],
    ]);
    const dropped = parsePatch("--- a/old.txt\n+++ b/new.txt\n@@ -1 +1 @@\n-a\n+b\n");
    expect(files(dropped).map(({ path, from }) => [path, from])).toStrictEqual([
      ["b/new.txt", "a/old.txt"],
    ]);
    const longer = parsePatch("--- old/x.ts\n+++ new/x.ts\n@@ -1 +1 @@\n-a\n+b\n");
    expect(files(longer).map(({ path, from }) => [path, from])).toStrictEqual([
      ["new/x.ts", "old/x.ts"],
    ]);
  });

  it("confirms the header of a binary patch whose names no other line confirms by its block, and by nothing less", () => {
    const header = "diff --git old/a.bin new/b.bin\nindex 1111111..2222222 100644\n";
    const block = `${header}GIT binary patch\nliteral 4\nD00000\n\n`;
    const file = only(block);
    expect([file?.from, file?.path, file?.notes]).toStrictEqual([
      "old/a.bin",
      "new/b.bin",
      ["Binary file"],
    ]);
    expect(texts(parsePatch(block))).toStrictEqual([]);
    const named = "diff --git a/x.bin b/y.bin\nindex 1111111..2222222 100644\n";
    const line = only(`${named}Binary files a/x.bin and b/y.bin differ\n`);
    expect([line?.from, line?.path]).toStrictEqual(["x.bin", "y.bin"]);
    expect(files(parsePatch(`${named}Binary files a/x.bin and b/z.bin differ\n`))).toStrictEqual(
      [],
    );
    const words = parsePatch(`${header}GIT binary patch\nliteral 4\nnot a payload line\n`);
    expect(files(words)).toStrictEqual([]);
  });

  it("reads the binary add and delete git writes, and a block cut right after literal 0 confirms nothing", () => {
    const real =
      "diff --git a/x.bin b/x.bin\ndeleted file mode 100644\nindex 5e07d261855586626d75321e8ab899341f972802..0000000000000000000000000000000000000000\nGIT binary patch\nliteral 0\nHcmV?d00001\n\nliteral 6\nNcmZQzWJ*j*1^@zG0V)6h\n\ndiff --git a/y.bin b/y.bin\nnew file mode 100644\nindex 0000000000000000000000000000000000000000..a903574af00b573ad9bdb2bccf8d93ed00c675de\nGIT binary patch\nliteral 2\nJcmZQz1^@sB00aO4\n\nliteral 0\nHcmV?d00001\n";
    expect(files(parsePatch(real)).map((file) => [file.path, file.change])).toStrictEqual([
      ["x.bin", "deleted"],
      ["y.bin", "added"],
    ]);
    expect(texts(parsePatch(real))).toStrictEqual([]);
    const cut =
      "diff --git old/a.bin new/b.bin\nindex 1111111..2222222 100644\nGIT binary patch\nliteral 0\n";
    expect(files(parsePatch(cut))).toStrictEqual([]);
  });

  it("reads plain diff -u, diff -r and Index: headers with timestamps", () => {
    const plain = parsePatch(
      "diff -u old/a.txt new/a.txt\n--- old/a.txt\t2026-01-05 10:00:00.000000000 +0000\n+++ new/a.txt\t2026-01-05 10:01:00.000000000 +0000\n@@ -1 +1 @@\n-a\n+b\n",
    );
    expect(files(plain).map(({ path, from, change }) => [path, from, change])).toStrictEqual([
      ["new/a.txt", "old/a.txt", "modified"],
    ]);
    const svn = parsePatch(
      "Index: src/a.txt\n===================================================================\n--- src/a.txt\t(revision 4)\n+++ src/a.txt\t(working copy)\n@@ -1 +1 @@\n-a\n+b\n",
    );
    expect(files(svn).map(({ path }) => path)).toStrictEqual(["src/a.txt"]);
    expect(texts(svn)).toStrictEqual([]);
    const two = parsePatch(
      "--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n--- /dev/null\n+++ y\n@@ -0,0 +1 @@\n+c\n",
    );
    expect(files(two).map(({ path, change }) => [path, change])).toStrictEqual([
      ["x", "modified"],
      ["y", "added"],
    ]);
  });

  it("takes omitted counts as one, a hunk with the space of its empty context lines stripped, and numbers a hunk that does not start at line 1", () => {
    const file = only(git("a.ts", "@@ -7,3 +9,3 @@\n a\n\n-b\n+c\n"));
    expect(rows(file)).toStrictEqual([[" 9|a", " 10|", "-9|b", "+11|c"]]);
    expect(rows(only(git("a.ts", "@@ -3 +3 @@\n-b\n+c\n")))).toStrictEqual([["-3|b", "+3|c"]]);
  });

  it("shows lines that the counts leave over as text, and stops a hunk whose counts are too large at the next header", () => {
    const small = parsePatch(git("a.ts", "@@ -1 +1 @@\n-a\n+b\n+extra\n"));
    expect(rows(files(small)[0])).toStrictEqual([["-1|a", "+1|b"]]);
    expect(texts(small)).toStrictEqual(["+extra"]);
    const large = parsePatch(`${git("a.ts", "@@ -1,9 +1,9 @@\n-a\n+b\n")}${git("b.ts")}`);
    expect(files(large).map(({ path, hunks }) => [path, hunks.flat().length])).toStrictEqual([
      ["a.ts", 2],
      ["b.ts", 2],
    ]);
    const big = only(git("a.ts", "@@ -3000000000 +3000000001 @@\n-a\n+b\n"));
    expect(big?.hunks.flat().map(({ sign, line }) => `${sign}${line}`)).toStrictEqual([
      "-3000000000",
      "+3000000001",
    ]);
    const limit = only(git("a.ts", "@@ -999999999999999 +1 @@\n-a\n+b\n"));
    expect(limit?.hunks.flat().map(({ sign, line }) => `${sign}${line}`)).toStrictEqual([
      "-999999999999999",
      "+1",
    ]);
  });

  it("shows a hunk header with a number of 16 digits, which no row could carry, as text", () => {
    const parts = parsePatch(git("a.ts", "@@ -9999999999999999 +1 @@\n-a\n+b\n"));
    expect(files(parts).map(({ hunks, notes }) => [hunks, notes])).toStrictEqual([
      [[], ["No changes to show"]],
    ]);
    expect(texts(parts)).toStrictEqual(["@@ -9999999999999999 +1 @@\n-a\n+b"]);
  });

  it("keeps the rows of a hunk whose counts are not met, and says so with the header of the hunk", () => {
    const file = only(git("a.ts", "@@ -1,4 +1,4 @@\n-old\n+new\n"));
    expect(rows(file)).toStrictEqual([["-1|old", "+1|new"]]);
    expect(file?.notes).toStrictEqual(["Incomplete hunk: @@ -1,4 +1,4 @@"]);
    expect(only(git("a.ts", "@@ -1,2 +1 @@\n-a\n+b\n"))?.notes).toStrictEqual([
      "Incomplete hunk: @@ -1,2 +1 @@",
    ]);
    const second = only(git("a.ts", "@@ -1 +1 @@\n-a\n+b\n@@ -9,3 +9,3 @@\n x\n"));
    expect(second?.notes).toStrictEqual(["Incomplete hunk: @@ -9,3 +9,3 @@"]);
    expect(only(git("a.ts", "@@ -1 +1 @@\n-a\n+b\n"))?.notes).toStrictEqual([]);
    const next = parsePatch(
      "--- a/x\n+++ b/x\n@@ -1,5 +1,5 @@\n-a\n+b\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-c\n+d\n",
    );
    expect(files(next).map(({ notes }) => notes)).toStrictEqual([
      ["Incomplete hunk: @@ -1,5 +1,5 @@"],
      [],
    ]);
  });

  it("gives each meta line of a git header its form, and shows a header whose lines have none as text", () => {
    const sentence =
      "diff --git is a command that compares two things\nindex is how git remembers staged work\n";
    expect(parsePatch(sentence)).toStrictEqual([{ kind: "text", text: sentence }]);
    const unnamed = "diff --git invalid-header-without-two-names\nindex 123..456\n";
    expect(parsePatch(unnamed)).toStrictEqual([{ kind: "text", text: unnamed }]);
    for (const line of [
      "index 123..456",
      "index abcd..efgh",
      "index 1111111..2222222 10064",
      "old mode 1006",
      "new file mode 100644 more",
      "similarity index high",
      "similarity index 100",
      "rename from ",
      "Binary files a/x differ",
    ]) {
      const source = `diff --git a/x b/x\n${line}\n`;
      expect(parsePatch(source), line).toStrictEqual([{ kind: "text", text: source }]);
    }
    expect(files(parsePatch("diff --git a/x b/x\nindex 83db48f..bf2a3c1\n"))).toHaveLength(1);
  });

  it("starts a git file only when the two names of its header name one file, or the files that a rename or a copy names", () => {
    const sentence =
      "diff --git is a command that compares two things\nindex 1111111..2222222 100644\n";
    expect(parsePatch(sentence)).toStrictEqual([{ kind: "text", text: sentence }]);
    const mismatch = "diff --git a/x b/y\nrename from p\nrename to q\n";
    expect(parsePatch(mismatch)).toStrictEqual([{ kind: "text", text: mismatch }]);
    const renamed = only("diff --git a/x y b/p q\nrename from x y\nrename to p q\n");
    expect([renamed?.from, renamed?.path]).toStrictEqual(["x y", "p q"]);
  });

  it("takes a diff, Index: or ==== line as a header only in its form and only before the names of a file", () => {
    const hunk = "--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n";
    for (const line of ["diff is a sentence", "diff -u is a sentence", "==", "Index:", "Index: "]) {
      const parts = parsePatch(`${line}\n${hunk}`);
      expect(texts(parts), line).toStrictEqual([line]);
      expect(files(parts), line).toHaveLength(1);
    }
    const stray = "--- a/x\n+++ b/x\n@@ nonsense\n-a\n";
    expect(parsePatch(stray)).toStrictEqual([{ kind: "text", text: stray }]);
  });

  it("ends a binary payload at the first line that is not one, and keeps what follows", () => {
    const head =
      "diff --git a/x.bin b/x.bin\nindex 1111111..2222222 100644\nGIT binary patch\nliteral 3\nCabcde\n";
    const next =
      "diff --git a/y.ts b/y.ts\nindex 1111111..2222222 100644\n--- a/y.ts\n+++ b/y.ts\n@@ -1 +1 @@\n-a\n+b\n";
    const missing = parsePatch(`${head}${next}`);
    expect(files(missing).map(({ path, notes }) => [path, notes])).toStrictEqual([
      ["x.bin", ["Binary file"]],
      ["y.ts", []],
    ]);
    const junk = parsePatch(`${head}!IMPORTANT annotation is not binary encoding\n`);
    expect(texts(junk)).toStrictEqual(["!IMPORTANT annotation is not binary encoding"]);
    const wrongLength = parsePatch(`${head}Cabcd\n`);
    expect(texts(wrongLength)).toStrictEqual(["Cabcd"]);
    const wrongLetters = parsePatch(`${head}Cab e!\n`);
    expect(texts(wrongLetters)).toStrictEqual(["Cab e!"]);
    const second = parsePatch(`${head}\nliteral 3\nCabcde\n\n${next}`);
    expect(files(second).map(({ path }) => path)).toStrictEqual(["x.bin", "y.ts"]);
    expect(texts(second)).toStrictEqual([]);
  });

  it("does not read a combined diff, prose or an empty file as a diff, and shows their text whole", () => {
    const combined =
      "diff --cc a.txt\nindex 1,2..3\n--- a/a.txt\n+++ b/a.txt\n@@@ -1,2 -1,2 +1,2 @@@\n  one\n+ two\n -three\n";
    expect(parsePatch(combined)).toStrictEqual([{ kind: "text", text: combined }]);
    const prose = "Thanks for the review.\n\nI will send the patch on Monday.\n";
    expect(parsePatch(prose)).toStrictEqual([{ kind: "text", text: prose }]);
    expect(parsePatch("")).toStrictEqual([]);
  });

  it("shows a text with no diff in it exactly as it is, blank lines included, and trims blank lines only where a text part meets a file, as spacing between them", () => {
    expect(parsePatch("\n\n")).toStrictEqual([{ kind: "text", text: "\n\n" }]);
    expect(parsePatch("alpha  \n\n")).toStrictEqual([{ kind: "text", text: "alpha  \n\n" }]);
    expect(texts(parsePatch(`\n\nnote\n\n${git("a.ts")}\n\nbye\n\n`))).toStrictEqual([
      "note",
      "bye",
    ]);
  });

  it("keeps the text of a combined diff that follows a normal file in its own text part", () => {
    const parts = parsePatch(
      `${git("a.ts")}diff --cc b.txt\nindex 1,2..3\n--- a/b.txt\n+++ b/b.txt\n@@@ -1 -1 +1 @@@\n- x\n`,
    );
    expect(files(parts).map(({ path }) => path)).toStrictEqual(["a.ts"]);
    expect(texts(parts)).toHaveLength(1);
    expect(texts(parts)[0]).toContain("@@@ -1 -1 +1 @@@");
  });

  it("reads a patch of a patch, whose content lines look like headers", () => {
    const inner = ["diff --git a/y b/y", "--- a/y", "+++ b/y", "@@ -1 +1 @@", "-a", "+b"];
    const outer = only(
      git(
        "x.patch",
        `@@ -0,0 +1,${inner.length} @@\n${inner.map((line) => `+${line}`).join("\n")}\n`,
      ),
    );
    expect(outer?.path).toBe("x.patch");
    expect(rows(outer)[0]).toHaveLength(6);
    expect(rows(outer)[0]?.[0]).toBe("+1|diff --git a/y b/y");
  });
});
