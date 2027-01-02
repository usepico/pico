import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type Packed, pack } from "@usepico/release-blob";
import { assetNames, releaseTargets } from "./release/assets.ts";
import { publishedVersionPattern } from "./release/published.ts";

const usage =
  "usage: bun scripts/release-blob.ts --target <darwin-arm64|windows-x64> --stage <dir with bin/, release/ and app/> --version <version> --out <dir>";

// The files that let an installed pico fetch only what changed: see scripts/release/README.md.
export const packBlob = (options: {
  readonly target: string;
  readonly stage: string;
  readonly version: string;
  readonly out: string;
}): Packed => {
  const { target, stage, version, out } = options;
  if (!publishedVersionPattern.test(version))
    throw new Error(`${version} is not a version of the form YYYY.MMDD.N`);
  mkdirSync(out, { recursive: true });
  const { blob, index } = assetNames(version, target);
  return pack({
    stage,
    roots: ["bin", "release", "app"],
    blob: join(out, blob),
    index: join(out, index),
  });
};

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      stage: { type: "string" },
      version: { type: "string" },
      out: { type: "string" },
    },
  });
  const { target, stage, version, out } = values;
  if (
    target === undefined ||
    !(releaseTargets as ReadonlyArray<string>).includes(target) ||
    stage === undefined ||
    version === undefined ||
    out === undefined
  ) {
    console.error(usage);
    process.exit(64);
  }
  const packed = packBlob({ target, stage: resolve(stage), version, out: resolve(out) });
  console.log(
    `${packed.files} files in ${packed.blobs} blobs: ${packed.blobBytes} bytes of blob and ${packed.indexBytes} bytes of index`,
  );
}
