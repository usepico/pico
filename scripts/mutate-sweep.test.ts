import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { counts, parseReport, survivorLines } from "./mutate-sweep.ts";

const script = join(import.meta.dirname, "mutate-sweep.ts");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const at = (line: number, column: number, endLine: number, endColumn: number) => ({
  start: { line, column },
  end: { line: endLine, column: endColumn },
});

it("prints each survived mutant on one line as file:line, mutator, and original -> replacement, in line order", () => {
  const source = [
    "export const limit = (n: number) => {",
    "  if (n > 10) return 10;",
    "  return n;",
    "};",
    'export const help = "Answers the smaller of n and ten, so a caller never sees more.";',
  ].join("\n");
  const report = parseReport(
    JSON.stringify({
      files: {
        "pkg/src/limit.ts": {
          source,
          mutants: [
            {
              mutatorName: "StringLiteral",
              replacement: '""',
              status: "Survived",
              location: at(5, 21, 5, 85),
            },
            {
              mutatorName: "BlockStatement",
              replacement: "{}",
              status: "Survived",
              location: at(1, 37, 4, 2),
            },
            {
              mutatorName: "EqualityOperator",
              replacement: "n >= 10",
              status: "Survived",
              location: at(2, 7, 2, 13),
            },
            {
              mutatorName: "ConditionalExpression",
              replacement: "false",
              status: "Killed",
              location: at(2, 7, 2, 13),
            },
            {
              mutatorName: "BooleanLiteral",
              replacement: "true",
              status: "Timeout",
              location: at(2, 7, 2, 13),
            },
          ],
        },
      },
    }),
  );
  expect(survivorLines(report)).toEqual([
    "pkg/src/limit.ts:1  BlockStatement  { if (n > 10) return 10; return n; } -> {}",
    "pkg/src/limit.ts:2  EqualityOperator  n > 10 -> n >= 10",
    'pkg/src/limit.ts:5  StringLiteral  "Answers the smaller of n and ten, so a caller never sees m… -> ""',
  ]);
  expect(counts(report)).toBe("5 mutants: 3 Survived, 1 Killed, 1 Timeout");
});

const files = (root: string) =>
  Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.parentPath.includes(".git") && entry.name !== ".git")
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [path, entry.isFile() ? readFileSync(path, "utf8") : null];
      }),
  );

it.each([
  {
    what: "a changed file",
    dir: "pkg",
    made: "pkg/src/a.ts",
    code: 1,
    says: "pkg has uncommitted changes",
  },
  {
    what: "an ignored file in src",
    dir: "pkg",
    made: "pkg/src/local.ts",
    code: 1,
    says: "!! pkg/src/local.ts",
  },
  {
    what: "an ignored non-ASCII file name in src",
    dir: "pkg",
    made: "pkg/src/私人.ts",
    code: 1,
    says: "!! pkg/src/私人.ts",
  },
  {
    what: "no TMPDIR to work in",
    dir: "pkg",
    made: "pkg/local.ts",
    code: 1,
    says: "cannot create a work dir",
  },
  {
    what: "another sweep's .stryker-tmp",
    dir: "pkg",
    made: ".stryker-tmp/backup-1",
    code: 1,
    says: ".stryker-tmp exists",
  },
  {
    what: "a space in its path",
    dir: "my pkg",
    made: "my pkg/src/b.ts",
    code: 2,
    says: "may contain only",
  },
])("refuses a package with $what and leaves every file in place", ({ dir, made, code, says }) => {
  const root = mkdtempSync(join(tmpdir(), "mutate-sweep-"));
  roots.push(root);
  const git = (...args: string[]) =>
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd: root,
    });
  for (const src of ["pkg/src", "my pkg/src"]) {
    mkdirSync(join(root, src), { recursive: true });
    writeFileSync(join(root, src, "a.ts"), "export const a = 1;\n");
  }
  writeFileSync(join(root, ".gitignore"), "local.ts\n私人.ts\n");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "--no-gpg-sign", "-m", "base");
  mkdirSync(join(root, made, ".."), { recursive: true });
  writeFileSync(join(root, made), "export const a = 2;\n");
  const before = files(root);

  // A missing TMPDIR stops a sweep that gets past its checks before it starts Stryker.
  const run = spawnSync(process.execPath, [script, dir], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, TMPDIR: join(root, "missing") },
  });

  expect(run.status).toBe(code);
  expect(run.stderr).toContain(says);
  expect(files(root)).toEqual(before);
});
