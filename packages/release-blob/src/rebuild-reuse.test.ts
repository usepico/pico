// @effect-diagnostics nodeBuiltinImport:off
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fresh, packStage, rebuilt } from "../test/helpers.ts";
import { makeStage, writeFile } from "../test/stage.ts";
import { describeTree } from "./index.ts";

// The stand-in at the file system boundary: a test sets `beforeCopy` to change what lies between the scan of an
// installed folder and the copy of one of its files.
const fileSystem = vi.hoisted(() => ({
  beforeCopy: undefined as ((from: string) => void) | undefined,
}));
// oxlint-disable-next-line eslint/no-restricted-properties -- the disk is the external boundary, and no other seam changes a file between the scan of an installed folder and its copy
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...original,
    copyFile: (from: string, ...rest: [string, number?]) => {
      fileSystem.beforeCopy?.(from);
      return original.copyFile(from, ...rest);
    },
  };
});

describe("rebuilding beside an installed version", () => {
  const twoVersions = () => {
    const oldStage = fresh();
    makeStage(oldStage);
    const newStage = fresh();
    makeStage(newStage);
    writeFile(join(newStage, "release", "lib", "b.js"), "export const b = 3;\n".repeat(50));
    writeFile(join(newStage, "release", "new.js"), "export const n = 1;\n".repeat(50));
    return { oldStage, newStage, packed: packStage(newStage) };
  };

  it("reads only the files that changed, from an installed folder that is laid out differently", async () => {
    const { oldStage, newStage, packed } = twoVersions();
    const out = fresh();
    const { result, requests } = await rebuilt(packed, [
      { prefix: "release", into: join(out, "release"), installed: join(oldStage, "release") },
    ]);
    expect(describeTree(join(out, "release"), "release")).toEqual(
      describeTree(join(newStage, "release"), "release"),
    );
    const changed = ["lib/b.js", "new.js"].map(
      (name) => readFileSync(join(newStage, "release", name)).length,
    );
    expect(result.fetched).toBe(2);
    expect(requests).toHaveLength(1);
    expect(result.blobBytes).toBeLessThan(changed.reduce((a, b) => a + b, 0));
  });

  it("makes no request when the installed folder holds every file", async () => {
    const stage = fresh();
    makeStage(stage);
    const packed = packStage(stage);
    const out = fresh();
    const { result, requests } = await rebuilt(packed, [
      { prefix: "release", into: join(out, "release"), installed: join(stage, "release") },
    ]);
    expect(requests).toHaveLength(0);
    expect(result.fetched).toBe(0);
    expect(describeTree(join(out, "release"), "release")).toEqual(
      describeTree(join(stage, "release"), "release"),
    );
  });

  it("does not reuse an installed file that was changed by hand, and takes its bytes from the blob", async () => {
    const stage = fresh();
    makeStage(stage);
    const packed = packStage(stage);
    const installed = fresh();
    makeStage(installed);
    const edited = join(installed, "release", "lib", "b.js");
    const original = readFileSync(edited, "utf8");
    writeFileSync(edited, original.replace("b = 2", "b = 9"));
    const out = fresh();
    const { result } = await rebuilt(packed, [
      { prefix: "release", into: join(out, "release"), installed: join(installed, "release") },
    ]);
    expect(readFileSync(join(out, "release", "lib", "b.js"), "utf8")).toBe(original);
    expect(result.fetched).toBe(1);
  });
});

afterEach(() => {
  fileSystem.beforeCopy = undefined;
});

describe("an installed file that changes or vanishes after the scan", () => {
  const scenario = () => {
    const stage = fresh();
    makeStage(stage);
    const packed = packStage(stage);
    const installed = fresh();
    makeStage(installed);
    const touched = join(installed, "release", "lib", "b.js");
    return { stage, packed, installed, touched };
  };
  const rebuiltWith = async (change: (touched: string) => void) => {
    const { stage, packed, installed, touched } = scenario();
    fileSystem.beforeCopy = (from) => {
      if (from === touched) change(touched);
    };
    const out = fresh();
    const { result } = await rebuilt(packed, [
      { prefix: "release", into: join(out, "release"), installed: join(installed, "release") },
    ]);
    expect(describeTree(join(out, "release"), "release")).toEqual(
      describeTree(join(stage, "release"), "release"),
    );
    return result;
  };

  it("is fetched from the blob when its bytes changed", async () => {
    const result = await rebuiltWith((touched) =>
      writeFileSync(touched, "export const b = 9;\n".repeat(50)),
    );
    expect(result.fetched).toBe(1);
  });

  it("is fetched from the blob when it was deleted", async () => {
    const result = await rebuiltWith((touched) => rmSync(touched));
    expect(result.fetched).toBe(1);
  });
});

describe("an installed folder that holds what a release never has", () => {
  it("is scanned without failing, and reuses the files it can read", async () => {
    const stage = fresh();
    makeStage(stage);
    const packed = packStage(stage);
    const installed = fresh();
    makeStage(installed);
    const release = join(installed, "release");
    symlinkSync("self", join(release, "self"));
    symlinkSync(join(release, "lib", "b.js", "x"), join(release, "through-a-file"));
    writeFile(join(release, "lib", "plain.txt"), "plain\n");
    const locked = join(release, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o000);
    const listed = join(release, "listed");
    mkdirSync(listed);
    writeFile(join(listed, "inside.txt"), "plain\n");
    chmodSync(listed, 0o444);
    const out = fresh();
    try {
      const { result } = await rebuilt(packed, [
        { prefix: "release", into: join(out, "release"), installed: release },
      ]);
      expect(result.fetched).toBe(0);
      expect(describeTree(join(out, "release"), "release")).toEqual(
        describeTree(join(stage, "release"), "release"),
      );
    } finally {
      chmodSync(locked, 0o755);
      chmodSync(listed, 0o755);
    }
  });

  it("holds nothing to reuse when it does not exist", async () => {
    const stage = fresh();
    makeStage(stage);
    const packed = packStage(stage);
    const out = fresh();
    const { result } = await rebuilt(packed, [
      { prefix: "release", into: join(out, "release"), installed: join(fresh(), "missing") },
    ]);
    expect(result.reused).toBe(0);
    expect(describeTree(join(out, "release"), "release")).toEqual(
      describeTree(join(stage, "release"), "release"),
    );
  });
});

describe("an installed file that cannot be read", () => {
  it.skipIf(process.getuid?.() === 0)(
    "is not reused, and its bytes come from the blob",
    async () => {
      const stage = fresh();
      makeStage(stage);
      const packed = packStage(stage);
      const installed = fresh();
      makeStage(installed);
      const locked = join(installed, "release", "lib", "b.js");
      chmodSync(locked, 0o000);
      const out = fresh();
      try {
        const { result } = await rebuilt(packed, [
          { prefix: "release", into: join(out, "release"), installed: join(installed, "release") },
        ]);
        expect(result.fetched).toBe(1);
        expect(readFileSync(join(out, "release", "lib", "b.js"), "utf8")).toBe(
          readFileSync(join(stage, "release", "lib", "b.js"), "utf8"),
        );
      } finally {
        chmodSync(locked, 0o644);
      }
    },
  );
});
