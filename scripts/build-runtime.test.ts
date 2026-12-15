import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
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

  it("appends -dirty and a hash of the changes when a tracked file has changed, is staged, removed or made executable, or an untracked file exists, even where git status hides untracked files", () => {
    const changed = committed();
    const sha = changed.head.slice(0, 12);
    const dirty = new RegExp(`^${sha}-dirty-[0-9a-f]{12}$`, "u");
    writeFileSync(join(changed.root, "a.txt"), "b\n");
    const edited = runtimeVersion(changed.root);
    expect(edited).toMatch(dirty);
    git(changed.root, "add", "a.txt");
    expect(runtimeVersion(changed.root)).toBe(edited);
    writeFileSync(join(changed.root, "a.txt"), "c\n");
    const editedAgain = runtimeVersion(changed.root);
    expect(editedAgain).toMatch(dirty);
    expect(editedAgain).not.toBe(edited);
    writeFileSync(join(changed.root, "a.txt"), "a\n");
    expect(runtimeVersion(changed.root)).toBe(sha);
    chmodSync(join(changed.root, "a.txt"), 0o755);
    expect(runtimeVersion(changed.root)).toMatch(dirty);
    chmodSync(join(changed.root, "a.txt"), 0o644);
    rmSync(join(changed.root, "a.txt"));
    expect(runtimeVersion(changed.root)).toMatch(dirty);

    const untracked = committed();
    writeFileSync(join(untracked.root, "b.txt"), "b\n");
    const added = runtimeVersion(untracked.root);
    expect(added).toMatch(new RegExp(`^${untracked.head.slice(0, 12)}-dirty-[0-9a-f]{12}$`, "u"));
    git(untracked.root, "config", "status.showUntrackedFiles", "no");
    expect(runtimeVersion(untracked.root)).toBe(added);
    chmodSync(join(untracked.root, "b.txt"), 0o755);
    expect(runtimeVersion(untracked.root)).not.toBe(added);
    chmodSync(join(untracked.root, "b.txt"), 0o644);
    expect(runtimeVersion(untracked.root)).toBe(added);
    writeFileSync(join(untracked.root, "b.txt"), "c\n");
    expect(runtimeVersion(untracked.root)).not.toBe(added);
    rmSync(join(untracked.root, "b.txt"));
    writeFileSync(join(untracked.root, "c.txt"), "b\n");
    expect(runtimeVersion(untracked.root)).not.toBe(added);
  });

  it("hashes an untracked nested git repository by its files, leaving out its .git", () => {
    const { root, head } = committed();
    const nested = join(root, "nested");
    mkdirSync(nested);
    git(nested, "init", "--quiet");
    writeFileSync(join(nested, "n.txt"), "n\n");
    const added = runtimeVersion(root);
    expect(added).toMatch(new RegExp(`^${head.slice(0, 12)}-dirty-[0-9a-f]{12}$`, "u"));
    git(nested, "add", "n.txt");
    expect(runtimeVersion(root)).toBe(added);
    writeFileSync(join(nested, "n.txt"), "m\n");
    expect(runtimeVersion(root)).not.toBe(added);
  });

  it("names the same working tree the same whether a new file is staged or not, and keeps a file whose stat changed but whose content did not clean", () => {
    const { root, head } = committed();
    const sha = head.slice(0, 12);
    writeFileSync(join(root, "b.txt"), "b\n");
    const added = runtimeVersion(root);
    expect(added).toMatch(new RegExp(`^${sha}-dirty-[0-9a-f]{12}$`, "u"));
    git(root, "add", "b.txt");
    expect(runtimeVersion(root)).toBe(added);
    rmSync(join(root, "b.txt"));
    expect(runtimeVersion(root)).toBe(sha);
    git(root, "reset", "--quiet");
    const later = statSync(join(root, "a.txt")).mtimeMs / 1000 + 60;
    utimesSync(join(root, "a.txt"), later, later);
    expect(git(root, "diff-index", "--name-only", "HEAD")).toBe("a.txt");
    expect(runtimeVersion(root)).toBe(sha);
  });

  it("hashes the regular files of an untracked nested git repository and leaves out a socket there", async () => {
    const { root } = committed();
    const nested = join(root, "nested");
    mkdirSync(nested);
    git(nested, "init", "--quiet");
    writeFileSync(join(nested, "n.txt"), "n\n");
    const before = runtimeVersion(root);
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(join(nested, "dev.sock"), resolve));
    try {
      expect(runtimeVersion(root)).toBe(before);
      writeFileSync(join(nested, "m.txt"), "m\n");
      const added = runtimeVersion(root);
      expect(added).not.toBe(before);
      writeFileSync(join(nested, "m.txt"), "o\n");
      expect(runtimeVersion(root)).not.toBe(added);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("hashes a symlink in an untracked nested git repository by its target, without following it, even when it loops", () => {
    const { root } = committed();
    const nested = join(root, "nested");
    mkdirSync(join(nested, "deep"), { recursive: true });
    git(nested, "init", "--quiet");
    writeFileSync(join(nested, "deep", "n.txt"), "n\n");
    symlinkSync("..", join(nested, "deep", "loop"));
    const looped = runtimeVersion(root);
    expect(runtimeVersion(root)).toBe(looped);
    rmSync(join(nested, "deep", "loop"));
    symlinkSync(".", join(nested, "deep", "loop"));
    expect(runtimeVersion(root)).not.toBe(looped);
  });

  it("compares a file marked skip-worktree or assume-unchanged with the commit: an edit, a deletion, a mode change or a symlink in its place is dirty, and the same content keeps the clean name", () => {
    const { root, head } = committed();
    const sha = head.slice(0, 12);
    const dirty = new RegExp(`^${sha}-dirty-[0-9a-f]{12}$`, "u");
    const file = join(root, "a.txt");
    for (const flag of ["--skip-worktree", "--assume-unchanged"]) {
      git(root, "update-index", flag, "a.txt");
      expect(runtimeVersion(root)).toBe(sha);
      writeFileSync(file, "b\n");
      const edited = runtimeVersion(root);
      expect(edited).toMatch(dirty);
      writeFileSync(file, "c\n");
      expect(runtimeVersion(root)).toMatch(dirty);
      expect(runtimeVersion(root)).not.toBe(edited);
      writeFileSync(file, "a\n");
      expect(runtimeVersion(root)).toBe(sha);
      chmodSync(file, 0o755);
      expect(runtimeVersion(root)).toMatch(dirty);
      chmodSync(file, 0o644);
      rmSync(file);
      expect(runtimeVersion(root)).toMatch(dirty);
      symlinkSync("a\n", file);
      expect(runtimeVersion(root)).toMatch(dirty);
      rmSync(file);
      writeFileSync(file, "a\n");
      expect(runtimeVersion(root)).toBe(sha);
      git(root, "update-index", "--no-skip-worktree", "--no-assume-unchanged", "a.txt");
    }
  });

  it("names a working tree that matches the commit clean whatever the index holds or flags", () => {
    const { root, head } = committed();
    const sha = head.slice(0, 12);
    writeFileSync(join(root, "a.txt"), "staged\n");
    git(root, "add", "a.txt");
    writeFileSync(join(root, "a.txt"), "a\n");
    expect(runtimeVersion(root)).toBe(sha);
    git(root, "update-index", "--skip-worktree", "a.txt");
    expect(runtimeVersion(root)).toBe(sha);
    git(root, "update-index", "--no-skip-worktree", "--assume-unchanged", "a.txt");
    expect(runtimeVersion(root)).toBe(sha);
    writeFileSync(join(root, "b.txt"), "b\n");
    git(root, "add", "b.txt");
    git(root, "update-index", "--skip-worktree", "b.txt");
    rmSync(join(root, "b.txt"));
    expect(runtimeVersion(root)).toBe(sha);
  });

  it("names the same changes the same in two checkouts of one commit, and leaves the index as it was", () => {
    const first = committed();
    writeFileSync(join(first.root, "kept.txt"), "kept\n");
    git(first.root, "add", "kept.txt");
    git(first.root, "commit", "--quiet", "-m", "kept");
    const second = { root: mkdtempSync(join(tmpdir(), "build-runtime-")) };
    roots.push(second.root);
    git(second.root, "clone", "--quiet", first.root, ".");
    for (const { root } of [first, second]) {
      writeFileSync(join(root, "a.txt"), "b\n");
      mkdirSync(join(root, "new"));
      writeFileSync(join(root, "new", "c.txt"), "c\n");
    }
    // A touched file whose content is unchanged makes git refresh its index on a porcelain diff.
    const touched = statSync(join(first.root, "kept.txt")).mtimeMs / 1000 + 5;
    utimesSync(join(first.root, "kept.txt"), touched, touched);
    const index = readFileSync(join(first.root, ".git", "index"));
    const indexTime = statSync(join(first.root, ".git", "index")).mtimeMs;
    expect(runtimeVersion(first.root)).toBe(runtimeVersion(second.root));
    expect(readFileSync(join(first.root, ".git", "index"))).toEqual(index);
    expect(statSync(join(first.root, ".git", "index")).mtimeMs).toBe(indexTime);
  });

  it("fails outside a git checkout", () => {
    const root = mkdtempSync(join(tmpdir(), "build-runtime-"));
    roots.push(root);
    expect(() => runtimeVersion(root)).toThrow(/git rev-parse HEAD failed/u);
  });
});

describe("build-runtime.ts", () => {
  const built = (parent: number) => {
    const root = mkdtempSync(join(tmpdir(), "build-runtime-"));
    roots.push(root);
    const outfile = join(root, "build", "pico-runtime");
    const run = Bun.spawnSync(
      [process.execPath, join(import.meta.dirname, "build-runtime.ts"), "--outfile", outfile],
      {
        env: { ...process.env, PICO_BUILD_PARENT: String(parent) },
        stdout: "ignore",
        stderr: "ignore",
      },
    );
    return { code: run.exitCode, written: existsSync(outfile) };
  };

  it("builds no runtime when the caller that PICO_BUILD_PARENT names is gone, and builds one while it lives", () => {
    const gone = Bun.spawnSync(["sh", "-c", "echo $$"]).stdout.toString().trim();
    expect(built(Number(gone))).toEqual({ code: 1, written: false });
    expect(built(process.pid)).toEqual({ code: 0, written: true });
  }, 120_000);
});
