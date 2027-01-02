import { spawnSync } from "node:child_process";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type ReadBlob, decodeIndex, describeTree, rebuild } from "@usepico/release-blob";
import { assetNames } from "./assets.ts";
import { tarProgram } from "../release-package.ts";

const roots = ["bin", "release", "app"] as const;

const usage =
  "usage: bun scripts/release/verify-blob.ts --dist <dir> --version <version> --target <target>";

const { values } = parseArgs({
  options: { dist: { type: "string" }, version: { type: "string" }, target: { type: "string" } },
});
if (values.dist === undefined || values.version === undefined || values.target === undefined) {
  console.error(usage);
  process.exit(64);
}
const dist = resolve(values.dist);
const names = assetNames(values.version, values.target);

const fail = (message: string): never => {
  console.error(`verify-blob: ${message}`);
  process.exit(1);
};

const work = mkdtempSync(join(tmpdir(), "verify-blob-"));
const blobFd = openSync(join(dist, names.blob), "r");
const readBlob: ReadBlob = async (offset, length) => {
  const bytes = Buffer.alloc(length);
  return bytes.subarray(0, readSync(blobFd, bytes, 0, length, offset));
};

const differences = (
  expected: ReadonlyArray<string>,
  actual: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const [want, have] = [new Set(expected), new Set(actual)];
  return [
    ...expected.filter((line) => !have.has(line)).map((line) => `missing: ${line}`),
    ...actual.filter((line) => !want.has(line)).map((line) => `unexpected: ${line}`),
  ];
};

const compare = (archive: string, rebuilt: string, what: string) => {
  for (const root of roots) {
    const expected = describeTree(join(archive, root), root);
    const found = differences(expected, describeTree(join(rebuilt, root), root));
    if (found.length > 0)
      fail(
        `${what}: ${root}/ differs from the archive in ${found.length} entries, the first: ${found.slice(0, 5).join("; ")}`,
      );
    console.log(`${what}: ${root}/ equals the archive's (${expected.length} entries)`);
  }
};

try {
  const archive = join(work, "archive");
  mkdirSync(archive);
  // -p keeps the modes that the archive holds, whatever the umask of this shell.
  const untar = spawnSync(tarProgram(), ["-xzpf", join(dist, names.archive), "-C", archive], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (untar.status !== 0) fail(`tar could not unpack ${names.archive}`);
  const index = decodeIndex(readFileSync(join(dist, names.index)));

  const fresh = join(work, "fresh");
  const nothing = await rebuild({
    index,
    readBlob,
    parts: roots.map((root) => ({ prefix: root, into: join(fresh, root) })),
  });
  compare(archive, fresh, "rebuilt with nothing installed");
  console.log(
    `${nothing.requests} requests, ${nothing.blobBytes} bytes of blob, ${nothing.fetched} files from the blob`,
  );
} finally {
  closeSync(blobFd);
  rmSync(work, { recursive: true, force: true });
}
