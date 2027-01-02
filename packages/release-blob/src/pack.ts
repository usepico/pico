// @effect-diagnostics nodeBuiltinImport:off
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compress } from "./compression.ts";
import { type BlobPart, type Entry, checkIndex, encodeIndex } from "./index-format.ts";
import { scanTree } from "./tree.ts";

export interface Packed {
  readonly files: number;
  readonly blobs: number;
  readonly blobBytes: number;
  readonly indexBytes: number;
}

// Writes the folders `roots` of `stage` as one blob, every distinct file compressed by itself and the results
// joined in the order of the paths, and as an index that says where each file is. Packing one stage twice
// writes the same two files.
export const pack = (options: {
  readonly stage: string;
  readonly roots: ReadonlyArray<string>;
  readonly blob: string;
  readonly index: string;
}): Packed => {
  const entries: Entry[] = [];
  const blobs: BlobPart[] = [];
  const blobOf = new Map<string, number>();
  const fd = openSync(options.blob, "w");
  let offset = 0;
  try {
    for (const root of options.roots.toSorted()) {
      for (const scanned of scanTree(join(options.stage, root), root)) {
        if (scanned.type !== "file") {
          entries.push(scanned);
          continue;
        }
        const bytes = readFileSync(scanned.absolute);
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        let blob = blobOf.get(sha256);
        if (blob === undefined) {
          const packed = compress(bytes);
          writeFileSync(fd, packed);
          blob = blobs.length;
          blobs.push({ sha256, offset, length: packed.length, size: bytes.length });
          blobOf.set(sha256, blob);
          offset += packed.length;
        }
        entries.push({ path: scanned.path, type: "file", mode: scanned.mode, blob });
      }
    }
  } finally {
    closeSync(fd);
  }
  const encoded = encodeIndex(checkIndex(entries, blobs));
  writeFileSync(options.index, encoded);
  return {
    files: entries.filter((entry) => entry.type === "file").length,
    blobs: blobs.length,
    blobBytes: offset,
    indexBytes: encoded.length,
  };
};
