// @effect-diagnostics nodeBuiltinImport:off
import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { makeStage, tempDir, writeFile } from "../test/stage.ts";
import {
  type Index,
  ReleaseBlobError,
  type ReadBlob,
  decodeIndex,
  describeTree,
  pack,
  rebuild,
} from "./index.ts";

const dirs: string[] = [];
const fresh = (): string => {
  const dir = tempDir();
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Packed {
  readonly stage: string;
  readonly blobFile: string;
  readonly indexFile: string;
}

const packStage = (stage: string, roots = ["release", "app"], into = fresh()): Packed => {
  const blobFile = join(into, "release.blob");
  const indexFile = join(into, "release.index.json.gz");
  pack({ stage, roots, blob: blobFile, index: indexFile });
  return { stage, blobFile, indexFile };
};

const reader = (
  blob: Uint8Array,
): { readonly read: ReadBlob; readonly requests: Array<[number, number]> } => {
  const requests: Array<[number, number]> = [];
  return {
    requests,
    read: async (offset, length) => {
      requests.push([offset, length]);
      return blob.subarray(offset, offset + length);
    },
  };
};

const rebuilt = async (
  packed: Packed,
  parts: Parameters<typeof rebuild>[0]["parts"],
  blob?: Uint8Array,
) => {
  const { read, requests } = reader(blob ?? readFileSync(packed.blobFile));
  const result = await rebuild({
    index: decodeIndex(readFileSync(packed.indexFile)),
    readBlob: read,
    parts,
  });
  return { result, requests };
};

const leftovers = (into: string) => [into, `${into}.partial`].filter((path) => existsSync(path));

const refusal = async (run: () => unknown): Promise<ReleaseBlobError> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof ReleaseBlobError) return error;
    throw error;
  }
  throw new Error("was not refused");
};

describe("rebuilding from nothing", () => {
  it("gives every folder of the stage back with its paths, bytes, modes and links", async () => {
    const stage = fresh();
    makeStage(stage);
    const packed = packStage(stage);
    const out = fresh();
    const { result } = await rebuilt(packed, [
      { prefix: "release", into: join(out, "versions", "1", "release") },
      { prefix: "app", into: join(out, "app") },
    ]);
    expect(describeTree(join(out, "versions", "1", "release"), "release")).toEqual(
      describeTree(join(stage, "release"), "release"),
    );
    expect(describeTree(join(out, "app"), "app")).toEqual(describeTree(join(stage, "app"), "app"));
    expect(result.reused).toBe(0);
    expect(describeTree(join(stage, "release"), "release").join("\n")).toMatch(
      /release\/empty-folder dir 750/u,
    );
    expect(describeTree(join(stage, "release"), "release").join("\n")).toMatch(
      /release\/lib\/up link dir \.\./u,
    );
  });

  it("stores a file that appears twice once", () => {
    const stage = fresh();
    makeStage(stage);
    const blobs = pack({
      stage,
      roots: ["release", "app"],
      blob: join(fresh(), "b"),
      index: join(fresh(), "i"),
    });
    expect(blobs.files - blobs.blobs).toBe(1);
  });

  it("writes the same two files for the same stage", () => {
    const stage = fresh();
    makeStage(stage);
    const [one, two] = [packStage(stage), packStage(stage)];
    expect(readFileSync(one.blobFile).equals(readFileSync(two.blobFile))).toBe(true);
    expect(readFileSync(one.indexFile).equals(readFileSync(two.indexFile))).toBe(true);
  });

  it("joins blobs that lie close together into one request", async () => {
    const stage = fresh();
    for (let at = 0; at < 20; at++)
      writeFile(
        join(stage, "release", `f${String(at).padStart(2, "0")}.txt`),
        `file ${at}\n`.repeat(30),
      );
    const packed = packStage(stage, ["release"]);
    const out = fresh();
    const { requests } = await rebuilt(packed, [{ prefix: "release", into: join(out, "release") }]);
    expect(requests).toHaveLength(1);
  });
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

describe("refusing a download that is wrong", () => {
  const stageWithPack = () => {
    const stage = fresh();
    makeStage(stage);
    return packStage(stage);
  };

  it("names the file whose bytes in the blob changed, and leaves no folder", async () => {
    const packed = stageWithPack();
    const blob = Buffer.from(readFileSync(packed.blobFile));
    const index = decodeIndex(readFileSync(packed.indexFile));
    const target = index.entries.find((entry) => entry.path === "release/lib/b.js");
    if (target?.type !== "file") throw new Error("no b.js");
    const part = index.blobs[target.blob];
    if (part === undefined) throw new Error("no blob");
    const at = part.offset + Math.floor(part.length / 2);
    blob[at] = (blob[at] ?? 0) ^ 0xff;
    const into = join(fresh(), "release");
    const error = await refusal(() => rebuilt(packed, [{ prefix: "release", into }], blob));
    expect(error.file).toBe("release/lib/b.js");
    expect(leftovers(into)).toEqual([]);
  });

  it("names the file whose bytes the blob cuts short, and leaves no folder", async () => {
    const packed = stageWithPack();
    const blob = readFileSync(packed.blobFile);
    const into = join(fresh(), "release");
    const error = await refusal(() =>
      rebuilt(packed, [{ prefix: "release", into }], blob.subarray(0, blob.length - 10)),
    );
    expect(error.file).toMatch(/^release\//u);
    expect(error.message).toMatch(/cut short/u);
    expect(leftovers(into)).toEqual([]);
  });

  it.each([
    ["differ from the SHA-256 in the index", 6, "another.txt\n"],
    ["has more than the 3 bytes that the index gives", 3, "hello\n"],
    ["has 6 bytes, not the 9 that the index gives", 9, "hello\n"],
  ])(
    "refuses a file whose unpacked bytes %s, even though the blob is a valid gzip",
    async (problem, size, promised) => {
      const member = gzipSync("hello\n");
      const index = decodeIndex(
        indexWith(
          [dir("release"), file("release/h.txt")],
          [
            {
              sha256: createHash("sha256").update(promised).digest("hex"),
              offset: 0,
              length: member.length,
              size,
            },
          ],
        ),
      );
      const { read } = reader(member);
      const into = join(fresh(), "release");
      const error = await refusal(() =>
        rebuild({ index, readBlob: read, parts: [{ prefix: "release", into }] }),
      );
      expect(error.file).toBe("release/h.txt");
      expect(error.message).toContain(problem);
      expect(leftovers(into)).toEqual([]);
    },
  );

  it("refuses an installed file that changed while the rebuild ran, and leaves no folder", async () => {
    const oldStage = fresh();
    makeStage(oldStage);
    const newStage = fresh();
    makeStage(newStage);
    writeFile(join(newStage, "release", "new.js"), "export const n = 1;\n");
    const packed = packStage(newStage, ["release"]);
    const blob = readFileSync(packed.blobFile);
    const installed = join(oldStage, "release", "lib", "b.js");
    const into = join(fresh(), "release");
    const error = await refusal(() =>
      rebuild({
        index: decodeIndex(readFileSync(packed.indexFile)),
        readBlob: async (offset, length) => {
          writeFileSync(installed, "export const b = 9;\n".repeat(50));
          return blob.subarray(offset, offset + length);
        },
        parts: [{ prefix: "release", into, installed: join(oldStage, "release") }],
      }),
    );
    expect(error.file).toBe("release/lib/b.js");
    expect(leftovers(into)).toEqual([]);
  });

  it("refuses an index cut short", () => {
    const packed = stageWithPack();
    const index = readFileSync(packed.indexFile);
    const error = (() => {
      try {
        decodeIndex(index.subarray(0, index.length - 20));
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(ReleaseBlobError);
    expect((error as ReleaseBlobError).file).toBe("the index");
  });

  it("refuses to write into an existing folder and leaves it as it was", async () => {
    const packed = stageWithPack();
    const into = join(fresh(), "release");
    writeFile(join(into, "mine.txt"), "mine\n");
    const error = await refusal(() => rebuilt(packed, [{ prefix: "release", into }]));
    expect(error.file).toBe(into);
    expect(readFileSync(join(into, "mine.txt"), "utf8")).toBe("mine\n");
  });

  it("removes what an earlier rebuild left beside the destination", async () => {
    const packed = stageWithPack();
    const into = join(fresh(), "release");
    writeFile(`${into}.partial`, "left by a crash\n");
    await rebuilt(packed, [{ prefix: "release", into }]);
    expect(leftovers(into)).toEqual([into]);
  });
});

describe("a run that fails while another run is still unpacking", () => {
  it("rejects with the first error only after every run has settled, so a retry meets no old write", async () => {
    const memberB = gzipSync("b\n");
    const two = decodeIndex(
      indexWith(
        [dir("release"), { ...file("release/a"), blob: 0 }, { ...file("release/b"), blob: 1 }],
        [
          {
            sha256: createHash("sha256").update("a\n").digest("hex"),
            offset: 0,
            length: 30,
            size: 2,
          },
          {
            sha256: createHash("sha256").update("b\n").digest("hex"),
            offset: 1_000_000,
            length: memberB.length,
            size: 2,
          },
        ],
      ),
    );
    const into = join(fresh(), "release");
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let settled = false;
    const failing = rebuild({
      index: two,
      readBlob: async (offset) => {
        if (offset === 0) throw new Error("failed download");
        await gate;
        return memberB;
      },
      parts: [{ prefix: "release", into }],
    }).finally(() => {
      settled = true;
    });
    const caught = failing.catch((error: unknown) => error);
    await sleep(50);
    expect(settled).toBe(false);
    open();
    expect(await caught).toMatchObject({ message: "failed download" });
    expect(leftovers(into)).toEqual([]);
    const retry = await rebuild({
      index: decodeIndex(
        indexWith(
          [dir("release"), { ...file("release/b"), blob: 0 }],
          [
            {
              sha256: createHash("sha256").update("b\n").digest("hex"),
              offset: 0,
              length: memberB.length,
              size: 2,
            },
          ],
        ),
      ),
      readBlob: async () => memberB,
      parts: [{ prefix: "release", into }],
    });
    expect(retry.fetched).toBe(1);
    expect(readFileSync(join(into, "b"), "utf8")).toBe("b\n");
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

const indexWith = (entries: ReadonlyArray<object>, blobs: ReadonlyArray<object> = []): Uint8Array =>
  gzipSync(JSON.stringify({ entries, blobs }));

const sha = "0".repeat(64);
const blob = { sha256: sha, offset: 0, length: 20, size: 0 };
const dir = (path: string) => ({ path, type: "dir", mode: 0o755 });
const file = (path: string) => ({ path, type: "file", mode: 0o644, blob: 0 });
const link = (path: string, target: string) => ({ path, type: "link", target, dir: true });

describe("the index example of scripts/release/README.md", () => {
  it("is an index that decodeIndex accepts", () => {
    const readme = readFileSync(
      join(import.meta.dirname, "../../../scripts/release/README.md"),
      "utf8",
    );
    const example = /```json\n([\s\S]*?)```/u.exec(readme)?.[1];
    if (example === undefined) throw new Error("the README has no json example");
    expect(decodeIndex(gzipSync(example)).entries).toHaveLength(5);
  });
});

describe("refusing an index whose paths are not safe", () => {
  const refused = (entries: ReadonlyArray<object>): ReleaseBlobError => {
    try {
      decodeIndex(indexWith(entries, [blob]));
    } catch (error) {
      if (error instanceof ReleaseBlobError) return error;
      throw error;
    }
    throw new Error("was not refused");
  };

  it.each([
    ["a path that leaves the folder", [dir("release"), file("release/../x")], "release/../x"],
    ["a path from the top that leaves it", [file("../x")], "../x"],
    [
      "a link that leads outside, with a file below it",
      [dir("release"), link("release/out", "../../.."), file("release/out/x")],
      "release/out",
    ],
    [
      "a file below a link that leads inside",
      [dir("release"), dir("release/a"), link("release/in", "a"), file("release/in/x")],
      "release/in/x",
    ],
    [
      "a file with no folder entry for its parent",
      [dir("release"), file("release/a/x")],
      "release/a/x",
    ],
    ["a backslash", [dir("release"), file("release/a\\b")], "release/a\\b"],
    ["a drive letter", [dir("release"), file("release/C:/x")], "release/C:/x"],
    ["a colon in a name", [dir("release"), file("release/a:b")], "release/a:b"],
    ["a trailing dot", [dir("release"), file("release/x.")], "release/x."],
    ["a trailing space", [dir("release"), file("release/x ")], "release/x "],
    ["a Windows device name", [dir("release"), file("release/NUL.txt")], "release/NUL.txt"],
    ["an empty name", [dir("release"), file("release//x")], "release//x"],
    [
      "two names that differ only in case",
      [dir("release"), file("release/Readme"), file("release/README")],
      "release/README",
    ],
    [
      "two names that differ only in Unicode normalization",
      [dir("release"), file("release/\u00e9"), file("release/e\u0301")],
      "release/e\u0301",
    ],
    ["an absolute link target", [dir("release"), link("release/l", "/etc")], "release/l"],
    ["a Windows absolute link target", [dir("release"), link("release/l", "C:/x")], "release/l"],
    [
      "a link target that leaves the folder",
      [dir("release"), dir("release/a"), link("release/a/l", "../../x")],
      "release/a/l",
    ],
    [
      "a chain of links that climbs out through a link",
      [
        dir("release"),
        dir("release/dir"),
        link("release/dir/link", ".."),
        link("release/a", "dir/link/.."),
      ],
      "release/a",
    ],
    [
      "a target with .. after a name",
      [
        dir("release"),
        dir("release/d"),
        dir("release/d/b"),
        link("release/d/l", "b/../../outside"),
      ],
      "release/d/l",
    ],
    [
      "a target that climbs through a folder spelled in another case",
      [dir("release"), dir("release/d"), link("release/l", "D/../x")],
      "release/l",
    ],
    [
      "a target that starts with . and then climbs",
      [dir("release"), dir("release/d"), link("release/d/l", "./..")],
      "release/d/l",
    ],
    ["a file at the top", [file("x")], "x"],
    ["the same path twice", [dir("release"), file("release/x"), file("release/x")], "release/x"],
    [
      "a mode with more than permission bits",
      [dir("release"), { path: "release/x", type: "file", mode: 0o4755, blob: 0 }],
      "release/x",
    ],
  ])("refuses %s and names the file", (_name, entries, named) => {
    expect(refused(entries).file).toBe(named);
  });

  it("accepts a link that stays inside its folder, also through a parent", () => {
    const index: Index = decodeIndex(
      indexWith(
        [
          dir("release"),
          dir("release/a"),
          dir("release/a/c"),
          dir("release/b"),
          link("release/a/l", "../b"),
          link("release/a/c/m", "../../b/x"),
          link("release/a/c/up", ".."),
        ],
        [blob],
      ),
    );
    expect(index.entries).toHaveLength(7);
  });
});

describe("modes", () => {
  it("keeps a read-only file and a read-only folder readable, and can rebuild again beside them", async () => {
    const stage = fresh();
    writeFile(join(stage, "release", "locked", "f.txt"), "f\n", 0o444);
    chmodSync(join(stage, "release", "locked"), 0o555);
    const packed = packStage(stage, ["release"]);
    const out = fresh();
    await rebuilt(packed, [{ prefix: "release", into: join(out, "one") }]);
    await rebuilt(packed, [
      { prefix: "release", into: join(out, "two"), installed: join(out, "one") },
    ]);
    expect(describeTree(join(out, "two"), "release")).toEqual(
      describeTree(join(stage, "release"), "release"),
    );
    for (const root of [stage, join(out, "one"), join(out, "two")])
      chmodSync(join(root, root === stage ? "release" : "", "locked"), 0o755);
  });

  it("removes a read-only folder that a crashed rebuild left, and rebuilds", async () => {
    const stage = fresh();
    writeFile(join(stage, "release", "f.txt"), "f\n");
    const packed = packStage(stage, ["release"]);
    const into = join(fresh(), "release");
    const locked = join(`${into}.partial`, "locked");
    writeFile(join(locked, "f.txt"), "left\n");
    chmodSync(locked, 0o555);
    await rebuilt(packed, [{ prefix: "release", into }]);
    expect(readFileSync(join(into, "f.txt"), "utf8")).toBe("f\n");
    expect(leftovers(into)).toEqual([into]);
  });
});
