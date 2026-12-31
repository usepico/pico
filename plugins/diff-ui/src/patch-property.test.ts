// @effect-diagnostics nodeBuiltinImport:off
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parsePatch } from "./patch.ts";

let home = "";
const run = (...args: ReadonlyArray<string>) =>
  execFileSync("git", ["-c", "core.quotepath=true", ...args], {
    cwd: home,
    encoding: "utf8",
    maxBuffer: 1 << 24,
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: home,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Mara Quay",
      GIT_AUTHOR_EMAIL: "mara@example.test",
      GIT_COMMITTER_NAME: "Mara Quay",
      GIT_COMMITTER_EMAIL: "mara@example.test",
      GIT_AUTHOR_DATE: "2026-01-05T10:00:00+00:00",
      GIT_COMMITTER_DATE: "2026-01-05T10:00:00+00:00",
    },
  });
const put = (name: string, content: string | Uint8Array) => {
  mkdirSync(join(home, name, ".."), { recursive: true });
  writeFileSync(join(home, name), content);
};
const commit = (message: string) => {
  run("add", "-A");
  run("commit", "-q", "-m", message);
};

const numbered = (count: number, mark: (at: number) => string) =>
  Array.from({ length: count }, (_, at) => mark(at)).join("\n");

const outputs: Record<string, string> = {};
const mnemonic: Array<string> = [];

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "diff-ui-property-"));
  run("init", "-q", "-b", "main");
  put("src/dock.ts", `${numbered(30, (at) => `export const n${at} = ${at};`)}\n`);
  put("src/pier.ts", `${numbered(12, (at) => `line ${at}`)}\n`);
  put("src/gone.ts", "old file\n");
  put("my file.txt", "alpha\nbeta\n");
  put("notes.md", "a\n--- b\n+++ c\nd");
  put("assets/logo.bin", Uint8Array.from([0, 1, 2, 3, 255, 0]));
  put("run.sh", "echo hi\n");
  commit("Start the harbor");
  put(
    "src/dock.ts",
    `${numbered(30, (at) => (at % 7 === 3 ? `export const changed${at} = true;` : `export const n${at} = ${at};`))}\n`,
  );
  run("mv", "src/pier.ts", "src/quay.ts");
  put("src/quay.ts", `${numbered(12, (at) => (at === 5 ? "FIVE" : `line ${at}`))}\n`);
  run("rm", "-q", "src/gone.ts");
  put("src/crane.ts", "export const crane = true;\n");
  put("my file.txt", "alpha\nGamma\n");
  put("notes.md", "a\n-- b\n++ c\nd\n");
  put("assets/logo.bin", Uint8Array.from([0, 9, 9, 3, 255, 0, 7]));
  run("update-index", "--chmod=+x", "run.sh");
  commit("Rename pier to quay");
  put(
    "src/dock.ts",
    `${numbered(31, (at) => (at === 20 ? "// the tide" : `export const n${at} = ${at};`))}\n`,
  );
  commit("Note the tide");
  run("checkout", "-q", "-b", "side", "HEAD~1");
  put(
    "src/dock.ts",
    `// side\n${numbered(30, (at) => (at % 7 === 3 ? `export const changed${at} = true;` : `export const n${at} = ${at};`))}\n`,
  );
  commit("Side change");
  run("checkout", "-q", "main");
  run("merge", "-q", "--no-edit", "side");
  put("harbor.patch", `${run("diff", "HEAD~3", "HEAD~2")}`);
  commit("Keep the patch");
  outputs["git diff"] = run("diff", "HEAD~4", "HEAD~3");
  outputs["git diff -M"] = run("diff", "-M", "HEAD~4", "HEAD~3");
  outputs["git diff --no-prefix"] = run("diff", "--no-prefix", "HEAD~4", "HEAD~3");
  outputs["git format-patch"] = run("format-patch", "--stdout", "-M", "HEAD~4..HEAD~2");
  outputs["git log -p"] = run("log", "-p", "-M", "--first-parent");
  outputs["git show --cc"] = run("show", "--cc", "HEAD~1");
  outputs["a patch of a patch"] = run("show", "HEAD");
  put("src/dock.ts", "export const n0 = 0;\nexport const worktree = true;\n");
  put("my file.txt", "alpha\nbeta\ndelta\n");
  run("add", "my file.txt");
  put("my file.txt", "alpha\nbeta\ndelta\nepsilon\n");
  for (const args of [[], ["HEAD"], ["HEAD~1", "HEAD"]])
    mnemonic.push(run("-c", "diff.mnemonicPrefix=true", "diff", ...args));
  outputs["git diff with mnemonic prefixes"] = mnemonic.join("");
});

afterAll(() => rmSync(home, { recursive: true, force: true }));

const known = [
  /^diff --git (?:"?a\/|(.+) \1$|\S+ \S+$|[^/ ]\/.+ [^/ ]\/.+$)/u,
  /^diff --(?:cc|combined) \S+$/u,
  /^Index: /u,
  /^=+$/u,
  /^(?:index|old mode|new mode|deleted file mode|new file mode|copy from|copy to|rename from|rename to|similarity index|dissimilarity index) /u,
  /^(?:--- |\+\+\+ )/u,
  /^@@@? /u,
  /^Binary files .* differ$/u,
  /^\\ No newline at end of file$/u,
];

// Every non-blank line of the input is a row of a file, a header line the parser knows, or a line of
// a text part.
const unaccounted = (source: string) => {
  const shown = new Map<string, number>();
  const add = (line: string) => shown.set(line, (shown.get(line) ?? 0) + 1);
  for (const part of parsePatch(source)) {
    if (part.kind === "text") part.text.split("\n").forEach(add);
    else for (const row of part.file.hunks.flat()) add(`${row.sign}${row.text}`);
  }
  const lost: Array<string> = [];
  let binary = false;
  for (const line of source.split("\n")) {
    if (line === "GIT binary patch" || /^(?:literal|delta) \d+$/u.test(line)) binary = true;
    else if (line === "") binary = false;
    if (binary || line.trim() === "" || known.some((pattern) => pattern.test(line))) continue;
    const left = shown.get(line) ?? 0;
    if (left === 0) lost.push(line);
    else shown.set(line, left - 1);
  }
  return lost;
};

const random = (seed: number) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const junk = [
  "garbage",
  "\\ IMPORTANT unparsed annotation",
  "\\ No newline at end of file",
  "diff --git a/x b/x",
  "--- a/y",
  "+++ b/y",
  "@@ -1,2 +1,2 @@",
  "Index: x",
  "+added",
  "-removed",
  " context",
  "-- ",
  "====",
];

const mutated = (source: string, next: () => number) => {
  const lines = source.split("\n");
  const out: Array<string> = [];
  for (const line of lines) {
    const roll = next();
    if (roll < 0.04) continue;
    out.push(line);
    if (roll > 0.96) out.push(line);
    else if (roll > 0.91) out.push(junk[Math.floor(next() * junk.length)] ?? "");
  }
  return out.join("\n");
};

describe("parsePatch over real git output", () => {
  it("accounts for every non-blank line of each kind of git output", () => {
    expect(Object.keys(outputs)).toHaveLength(8);
    for (const [kind, source] of Object.entries(outputs)) {
      expect(source.length, kind).toBeGreaterThan(100);
      expect(unaccounted(source), kind).toStrictEqual([]);
    }
  });

  it("shows the names of a diff with diff.mnemonicPrefix without git's one-character folders", () => {
    expect(mnemonic.map((each) => /^diff --git (.)\//u.exec(each)?.[1])).toStrictEqual([
      "i",
      "c",
      "a",
    ]);
    const files = mnemonic
      .slice(0, 2)
      .flatMap((each) =>
        parsePatch(each).flatMap((part) => (part.kind === "file" ? [part.file] : [])),
      );
    expect(files.map(({ path, from }) => [path, from])).toStrictEqual([
      ["my file.txt", undefined],
      ["src/dock.ts", undefined],
      ["my file.txt", undefined],
      ["src/dock.ts", undefined],
    ]);
  });

  it("accounts for every non-blank line after lines are inserted, removed and doubled in it", () => {
    for (const [kind, source] of Object.entries(outputs))
      for (let seed = 1; seed <= 40; seed++) {
        const changed = mutated(source, random(seed));
        expect(unaccounted(changed), `${kind} seed ${seed}`).toStrictEqual([]);
      }
  });
});
