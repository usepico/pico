import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runtimeVersion } from "./build-runtime.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const git = (root: string, ...args: string[]) =>
  Bun.spawnSync(["git", "-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], {
    cwd: root,
  })
    .stdout.toString()
    .trim();

const committed = () => {
  const root = mkdtempSync(join(tmpdir(), "build-runtime-"));
  roots.push(root);
  git(root, "init", "--quiet");
  writeFileSync(join(root, "a.txt"), "a\n");
  git(root, "add", "a.txt");
  git(root, "commit", "--quiet", "-m", "a");
  return { root, head: git(root, "rev-parse", "HEAD") };
};

describe("runtimeVersion", () => {
  it("is the first 12 characters of the commit on a clean checkout", () => {
    const { root, head } = committed();
    expect(head).toMatch(/^[0-9a-f]{40}$/u);
    expect(runtimeVersion(root)).toBe(head.slice(0, 12));
  });

  it("appends -dirty when a tracked file has changed or an untracked file exists, even where git status hides untracked files", () => {
    const changed = committed();
    writeFileSync(join(changed.root, "a.txt"), "b\n");
    expect(runtimeVersion(changed.root)).toBe(`${changed.head.slice(0, 12)}-dirty`);

    const untracked = committed();
    writeFileSync(join(untracked.root, "b.txt"), "b\n");
    expect(runtimeVersion(untracked.root)).toBe(`${untracked.head.slice(0, 12)}-dirty`);
    git(untracked.root, "config", "status.showUntrackedFiles", "no");
    expect(runtimeVersion(untracked.root)).toBe(`${untracked.head.slice(0, 12)}-dirty`);
  });

  it("fails outside a git checkout", () => {
    const root = mkdtempSync(join(tmpdir(), "build-runtime-"));
    roots.push(root);
    expect(() => runtimeVersion(root)).toThrow(/git rev-parse HEAD failed/u);
  });
});
