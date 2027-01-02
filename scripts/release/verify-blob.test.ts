import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { packBlob } from "../release-blob.ts";
import { assetNames } from "./assets.ts";
import { tempDir } from "../test/release-stubs.ts";

const version = "2026.1229.0";
const target = "darwin-arm64";

const stage = (text: string): string => {
  const root = join(tempDir(), "stage");
  for (const [path, body] of [
    ["bin/usepico", "usepico\n"],
    ["release/lib/a.js", text],
    ["app/main.js", "app\n"],
  ] as const) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
};

// The blob holds `blobText` and the archive holds `archiveText` in release/lib/a.js.
const verified = (blobText: string, archiveText: string, tmp = tempDir(), withoutBlob = false) => {
  const dist = join(tempDir(), "dist");
  packBlob({ target, stage: stage(blobText), version, out: dist });
  const archive = join(dist, assetNames(version, target).archive);
  const packed = Bun.spawnSync([
    "tar",
    "-czf",
    archive,
    "-C",
    stage(archiveText),
    "bin",
    "release",
    "app",
  ]);
  expect(packed.exitCode).toBe(0);
  if (withoutBlob) rmSync(join(dist, assetNames(version, target).blob));
  const run = Bun.spawnSync(
    [
      "bun",
      join(import.meta.dirname, "verify-blob.ts"),
      "--dist",
      dist,
      "--version",
      version,
      "--target",
      target,
    ],
    { stdout: "pipe", stderr: "pipe", env: { ...process.env, TMPDIR: tmp } },
  );
  return { code: run.exitCode, out: run.stdout.toString(), err: run.stderr.toString() };
};

describe("verify-blob.ts", () => {
  it("passes when the blob and the index rebuild what the archive holds", () => {
    const run = verified("same\n", "same\n");
    expect(run.code).toBe(0);
    expect(run.out).toContain("release/ equals the archive's");
  });

  it("fails and names the entry when a file of the archive differs from the blob's", () => {
    const run = verified("one\n", "two\n");
    expect(run.code).toBe(1);
    expect(run.err).toContain("release/ differs from the archive");
    expect(run.err).toContain("release/lib/a.js");
  });

  it("removes its temporary folder after a mismatch", () => {
    const tmp = tempDir();
    expect(verified("one\n", "two\n", tmp).code).toBe(1);
    expect(readdirSync(tmp)).toEqual([]);
  });

  it("removes its temporary folder when the blob is missing", () => {
    const tmp = tempDir();
    expect(verified("same\n", "same\n", tmp, true).code).toBe(1);
    expect(readdirSync(tmp)).toEqual([]);
  });
});
