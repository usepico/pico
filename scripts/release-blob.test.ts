import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeIndex, describeTree, rebuild } from "@usepico/release-blob";
import { describe, expect, it } from "vitest";
import { packBlob } from "./release-blob.ts";
import { tempDir } from "./test/release-stubs.ts";

const stageWithFiles = () => {
  const stage = join(tempDir(), "stage");
  for (const [path, text] of [
    ["bin/usepico", "usepico\n"],
    ["release/release.json", '{"version":"2026.1229.0"}\n'],
    ["release/node_modules/a/index.js", "export {};\n"],
    ["app/pico.app/Contents/version", "2026.1229.0\n"],
  ] as const) {
    mkdirSync(join(stage, path, ".."), { recursive: true });
    writeFileSync(join(stage, path), text);
  }
  symlinkSync("a", join(stage, "release", "node_modules", "b"), "dir");
  return stage;
};

describe("packBlob", () => {
  it("writes one blob and one index beside the archive, named for the version and the target, that rebuild bin, release and app", async () => {
    const stage = stageWithFiles();
    const out = join(tempDir(), "dist");
    packBlob({ target: "windows-x64", stage, version: "2026.1229.0", out });
    expect(readdirSync(out).toSorted()).toEqual([
      "pico-2026.1229.0-windows-x64.blob",
      "pico-2026.1229.0-windows-x64.index.json.gz",
    ]);
    const blob = readFileSync(join(out, "pico-2026.1229.0-windows-x64.blob"));
    const into = join(tempDir(), "rebuilt");
    await rebuild({
      index: decodeIndex(readFileSync(join(out, "pico-2026.1229.0-windows-x64.index.json.gz"))),
      readBlob: async (offset, length) => blob.subarray(offset, offset + length),
      parts: ["bin", "release", "app"].map((prefix) => ({ prefix, into: join(into, prefix) })),
    });
    for (const root of ["bin", "release", "app"])
      expect(describeTree(join(into, root), root)).toEqual(describeTree(join(stage, root), root));
  });

  it("refuses a name that is no published version", () => {
    expect(() =>
      packBlob({
        target: "darwin-arm64",
        stage: stageWithFiles(),
        version: "nightly",
        out: tempDir(),
      }),
    ).toThrow("nightly is not a version");
  });
});
