import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as DateTime from "effect/DateTime";
import { afterEach, describe, expect, it } from "vitest";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const git = (root: string, ...args: string[]) => {
  const run = Bun.spawnSync(
    ["git", "-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args],
    { cwd: root },
  );
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return run.stdout.toString().trim();
};

const repo = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "release-version-")));
  roots.push(root);
  git(root, "init", "-q", "-b", "main");
  return root;
};

const commit = (root: string, text: string) => {
  writeFileSync(join(root, "file.txt"), text);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", text);
};

const today = (() => {
  const { year, month, day } = DateTime.toPartsUtc(DateTime.nowUnsafe());
  return `${year}.${month * 100 + day}`;
})();

const decide = (root: string) => {
  const run = Bun.spawnSync(["bun", join(import.meta.dirname, "release-version.ts")], {
    cwd: root,
  });
  expect(run.exitCode).toBe(0);
  return Object.fromEntries(
    run.stdout
      .toString()
      .trim()
      .split("\n")
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
};

describe("release-version.ts", () => {
  it("releases the next version of today when no version tag exists, and ignores a nightly tag", () => {
    const root = repo();
    commit(root, "one");
    expect(decide(root)).toEqual({ version: `${today}.0`, skip: "false", reason: "" });
    git(root, "tag", "nightly");
    expect(decide(root)).toEqual({ version: `${today}.0`, skip: "false", reason: "" });
  });

  it("skips, naming the tag, when the files equal those of the newest version", () => {
    const root = repo();
    commit(root, "one");
    git(root, "tag", `${today}.0`);
    git(root, "tag", "nightly");
    expect(decide(root)).toEqual({
      version: `${today}.1`,
      skip: "true",
      reason: `nothing new since ${today}.0: this checkout has the same files`,
    });
  });

  it("releases after one new commit, and skips again when the next commit reverts it", () => {
    const root = repo();
    commit(root, "one");
    git(root, "tag", `${today}.0`);
    commit(root, "two");
    git(root, "tag", "nightly");
    expect(decide(root)).toEqual({ version: `${today}.1`, skip: "false", reason: "" });
    commit(root, "one");
    expect(decide(root).skip).toBe("true");
    expect(decide(root).reason).toBe(
      `nothing new since ${today}.0: this checkout has the same files`,
    );
  });

  it("skips when the checkout is an ancestor of the newest version", () => {
    const root = repo();
    commit(root, "one");
    commit(root, "two");
    git(root, "tag", `${today}.0`);
    git(root, "tag", "nightly");
    git(root, "checkout", "-q", "HEAD~1");
    expect(decide(root)).toEqual({
      version: `${today}.1`,
      skip: "true",
      reason: `nothing new since ${today}.0: this commit is part of it`,
    });
  });

  it("compares with the newest version by number: 2026.1230.10 beats 2026.1230.9, and 2027.112.0 beats 2026.1230.1", () => {
    const root = repo();
    commit(root, "one");
    git(root, "tag", "2026.1230.9");
    commit(root, "two");
    git(root, "tag", "2026.1230.10");
    commit(root, "three");
    expect(decide(root).skip).toBe("false");
    git(root, "reset", "-q", "--hard", "HEAD~1");
    expect(decide(root).reason).toContain("since 2026.1230.10:");
    const other = repo();
    commit(other, "one");
    git(other, "tag", "2026.1230.1");
    commit(other, "two");
    git(other, "tag", "2027.112.0");
    git(other, "checkout", "-q", "HEAD~1");
    expect(decide(other).reason).toContain("since 2027.112.0:");
  });
});
