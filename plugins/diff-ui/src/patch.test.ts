import { describe, expect, it } from "vitest";
import { formatPatch, harborPatch } from "../test/patches.ts";
import { type PatchFile, type PatchPart, parsePatch } from "./patch.ts";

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
  `diff --git a/${name} b/${name}\nindex 1..2 100644\n--- a/${name}\n+++ b/${name}\n${hunk}`;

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
      'diff --git "a/n\\303\\251.txt" "b/n\\303\\251.txt"\nindex 1..2 100644\n--- "a/n\\303\\251.txt"\n+++ "b/n\\303\\251.txt"\n@@ -1 +1 @@\n-a\n+b\n',
    );
    expect(files(quoted).map(({ path }) => path)).toStrictEqual(["né.txt"]);
    const spaced = parsePatch(
      "diff --git a/my file.txt b/my file.txt\nindex 1..2 100644\n--- a/my file.txt\t\n+++ b/my file.txt\t\n@@ -1 +1 @@\n-a\n+b\n",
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
      "diff --git src/a.ts src/a.ts\nindex 1..2 100644\n--- src/a.ts\n+++ src/a.ts\n@@ -1 +1 @@\n-a\n+b\n" +
        "diff --git a/x b/x\nnew file mode 100644\nindex 0..3\n--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n+c\n",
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
      "diff --git a/x.bin b/x.bin\nnew file mode 100644\nindex 0..1\nGIT binary patch\nliteral 3\nzcmZQz\n\nliteral 0\nHcmV?d00001\n\nthanks\ndiff --git a/y.bin b/y.bin\ndeleted file mode 100644\nindex 1..0\nBinary files a/y.bin and /dev/null differ\n",
    );
    expect(files(parts).map(({ path, change, notes }) => [path, change, notes])).toStrictEqual([
      ["x.bin", "added", ["Binary file"]],
      ["y.bin", "deleted", ["Binary file"]],
    ]);
    expect(texts(parts)).toStrictEqual(["thanks"]);
  });
});

describe("parsePatch of other diffs", () => {
  it("reads plain diff -u, diff -r and Index: headers with timestamps", () => {
    const plain = parsePatch(
      "diff -u old/a.txt new/a.txt\n--- old/a.txt\t2026-01-05 10:00:00.000000000 +0000\n+++ new/a.txt\t2026-01-05 10:01:00.000000000 +0000\n@@ -1 +1 @@\n-a\n+b\n",
    );
    expect(files(plain).map(({ path, change }) => [path, change])).toStrictEqual([
      ["new/a.txt", "modified"],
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
    const huge = only(git("a.ts", "@@ -99999999999999999999 +1 @@\n-a\n+b\n"));
    expect(huge?.hunks.flat().map(({ sign, line }) => `${sign}${line}`)).toStrictEqual([
      "-2147483647",
      "+1",
    ]);
  });

  it("does not read a combined diff, prose or an empty file as a diff, and shows their text whole", () => {
    const combined =
      "diff --cc a.txt\nindex 1,2..3\n--- a/a.txt\n+++ b/a.txt\n@@@ -1,2 -1,2 +1,2 @@@\n  one\n+ two\n -three\n";
    expect(parsePatch(combined)).toStrictEqual([{ kind: "text", text: combined.trimEnd() }]);
    const prose = "Thanks for the review.\n\nI will send the patch on Monday.\n";
    expect(parsePatch(prose)).toStrictEqual([{ kind: "text", text: prose.trimEnd() }]);
    expect(parsePatch("")).toStrictEqual([]);
    expect(parsePatch("\n\n")).toStrictEqual([]);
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
