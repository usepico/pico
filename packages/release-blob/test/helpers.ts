// @effect-diagnostics nodeBuiltinImport:off
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach } from "vitest";
import { ReleaseBlobError, type ReadBlob, decodeIndex, pack, rebuild } from "../src/index.ts";
import { makeStage, tempDir } from "./stage.ts";

const dirs: string[] = [];
export const fresh = (): string => {
  const dir = tempDir();
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export interface Packed {
  readonly stage: string;
  readonly blobFile: string;
  readonly indexFile: string;
}

export const packStage = (stage: string, roots = ["release", "app"], into = fresh()): Packed => {
  const blobFile = join(into, "release.blob");
  const indexFile = join(into, "release.index.json.gz");
  pack({ stage, roots, blob: blobFile, index: indexFile });
  return { stage, blobFile, indexFile };
};

export const reader = (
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

export const rebuilt = async (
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

export const leftovers = (into: string) =>
  [into, `${into}.partial`].filter((path) => existsSync(path));

export const refusal = async (run: () => unknown): Promise<ReleaseBlobError> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof ReleaseBlobError) return error;
    throw error;
  }
  throw new Error("was not refused");
};

export const stageOf = (stage: string): string => {
  makeStage(stage);
  return stage;
};
