import { mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const script = join(import.meta.dirname, "vendor-effect.ts");

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const write = (path: string, value: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value)}\n`);
};

// A checkout whose root and packages/a use effect 4.2.0, beside one more workspace that pins effect
// 4.1.7 in its own node_modules, and a cache that already holds effect 4.2.0's source.
const checkout = (pinned: string) => {
  const root = mkdtempSync(join(tmpdir(), "vendor-effect-"));
  roots.push(root);
  write(join(root, "package.json"), {
    workspaces: { packages: ["packages/*", pinned] },
    devDependencies: { effect: "4.2.0" },
  });
  write(join(root, "node_modules/effect/package.json"), { name: "effect", version: "4.2.0" });
  write(join(root, "packages/a/package.json"), { name: "a", dependencies: { effect: "4.2.0" } });
  write(join(root, pinned, "package.json"), { name: "old", dependencies: { effect: "4.1.7" } });
  write(join(root, pinned, "node_modules/effect/package.json"), {
    name: "effect",
    version: "4.1.7",
  });
  const cache = join(root, "cache/pico/vendors/effect@4.2.0");
  mkdirSync(cache, { recursive: true });
  writeFileSync(join(cache, ".vendored-tag"), "effect@4.2.0\n");
  writeFileSync(join(cache, "LLMS.md"), "# effect\n");
  const run = Bun.spawnSync([process.execPath, script], {
    cwd: root,
    env: { ...process.env, XDG_CACHE_HOME: join(root, "cache") },
  });
  return { root, cache, code: run.exitCode, stderr: run.stderr.toString() };
};

describe("vendor-effect", () => {
  it("links the effect the workspaces use, leaving out a test fixture that pins another effect", () => {
    const { root, cache, code, stderr } = checkout("packages/a/test/fixtures/old");
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(readlinkSync(join(root, "repos/effect"))).toBe(cache);
  });

  it("refuses a workspace outside test fixtures that pins another effect", () => {
    const { code, stderr } = checkout("packages/old");
    expect(code).toBe(1);
    expect(stderr).toContain("mixed Effect versions: 4.2.0 and 4.1.7");
  });
});
