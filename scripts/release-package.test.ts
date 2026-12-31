import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { packageRelease } from "./release-package.ts";
import { packaged, repo } from "./test/release-mac-package.ts";
import { tempDir } from "./test/release-stubs.ts";

describe("packageRelease", () => {
  it("writes the archive with bin/, release/ and app/, its sha256 in shasum's format, and an install.sh that names that version and sha256", () => {
    const pkg = packaged("2026.1229.0");
    expect(readdirSync(pkg.out).toSorted()).toEqual([
      "install.sh",
      "pico-2026.1229.0-darwin-arm64.tar.gz",
      "pico-2026.1229.0-darwin-arm64.tar.gz.sha256",
    ]);
    const listing = Bun.spawnSync(["tar", "-tzf", pkg.archive]).stdout.toString();
    expect(
      listing
        .split("\n")
        .filter((path) => /^(\.\/)?(bin|release)\/[^/]+$/u.test(path))
        .map((path) => path.replace(/^\.\//u, ""))
        .toSorted(),
    ).toEqual(["bin/usepico", "bin/pico-launcher", "release/release.json"]);
    expect(listing).toContain("app/pico.app/Contents/MacOS/pico");
    const sha = readFileSync(`${pkg.archive}.sha256`, "utf8");
    const check = Bun.spawnSync(["shasum", "-a", "256", "-c", "-"], {
      cwd: pkg.out,
      stdin: Buffer.from(sha),
    });
    expect(check.exitCode).toBe(0);
    const script = readFileSync(join(pkg.out, "install.sh"), "utf8");
    expect(script).toContain(
      `version='2026.1229.0'\nsha256='${sha.split(" ")[0]}'\nrepo='${repo}'\n`,
    );
    expect(script.trimEnd().split("\n").at(-1)).toBe("main");
  });

  it("refuses a release of another version and a name that is no published version", () => {
    const root = tempDir();
    mkdirSync(join(root, "binaries"));
    mkdirSync(join(root, "stage", "release"), { recursive: true });
    writeFileSync(join(root, "stage", "release", "release.json"), '{"version":"2026.1229.0"}\n');
    const options = {
      target: "darwin-arm64" as const,
      stage: join(root, "stage"),
      binaries: join(root, "binaries"),
      repo,
      out: join(root, "out"),
    };
    expect(() => packageRelease({ ...options, version: "2026.1229.1" })).toThrow(
      "is version 2026.1229.0, not 2026.1229.1",
    );
    expect(() => packageRelease({ ...options, version: "f28009b90c7f" })).toThrow(
      "f28009b90c7f is not a version of the form YYYY.MMDD.N",
    );
    expect(existsSync(join(root, "out"))).toBe(false);
  });

  it("refuses a stage that has no app and writes nothing", () => {
    const root = tempDir();
    mkdirSync(join(root, "binaries"));
    mkdirSync(join(root, "stage", "release"), { recursive: true });
    writeFileSync(join(root, "stage", "release", "release.json"), '{"version":"2026.1229.0"}\n');
    expect(() =>
      packageRelease({
        target: "darwin-arm64",
        stage: join(root, "stage"),
        binaries: join(root, "binaries"),
        version: "2026.1229.0",
        repo,
        out: join(root, "out"),
      }),
    ).toThrow("app/pico.app is missing");
    expect(existsSync(join(root, "out"))).toBe(false);
  });
});
