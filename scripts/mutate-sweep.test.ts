import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

it("refuses a package with uncommitted changes and leaves them in place", () => {
  const root = mkdtempSync(join(tmpdir(), "mutate-sweep-"));
  roots.push(root);
  const git = (...args: string[]) =>
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd: root,
    });
  mkdirSync(join(root, "pkg/src"), { recursive: true });
  writeFileSync(join(root, "pkg/src/a.ts"), "export const a = 1;\n");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "--no-gpg-sign", "-m", "base");
  writeFileSync(join(root, "pkg/src/a.ts"), "export const a = 2;\n");

  const run = spawnSync(process.execPath, [script, "pkg"], { cwd: root, encoding: "utf8" });

  expect(run.status).toBe(1);
  expect(run.stderr).toContain("pkg has uncommitted changes");
  expect(readFileSync(join(root, "pkg/src/a.ts"), "utf8")).toBe("export const a = 2;\n");
});
