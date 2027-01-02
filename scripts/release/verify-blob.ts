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
import {
  type Index,
  type ReadBlob,
  decodeIndex,
  describeTree,
  rebuild,
} from "@usepico/release-blob";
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

class Mismatch extends Error {}

const fail = (message: string): never => {
  throw new Mismatch(message);
};

const work = mkdtempSync(join(tmpdir(), "verify-blob-"));
let blobFd: number | undefined;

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

// describeTree finds a link's kind by following it, so a folder link made as a file link looks right there. On Windows
// the link's own Directory attribute tells them apart.
const windowsLinkKinds = (paths: ReadonlyArray<string>): ReadonlyMap<string, boolean> => {
  const listed = spawnSync(
    "pwsh",
    [
      "-NoProfile",
      "-Command",
      '$input | ForEach-Object { $item = Get-Item -LiteralPath $_ -Force; $isDirectory = ($item.Attributes -band [IO.FileAttributes]::Directory) -ne 0; "$isDirectory`t$_" }',
    ],
    { input: paths.join("\n"), encoding: "utf8", maxBuffer: 1024 ** 3 },
  );
  if (listed.status !== 0) fail(`pwsh could not read the kind of the links: ${listed.stderr}`);
  return new Map(
    listed.stdout
      .split(/\r?\n/u)
      .filter((line) => line !== "")
      .map((line) => {
        const [isDirectory = "", ...path] = line.split("\t");
        return [path.join("\t"), isDirectory === "True"] as const;
      }),
  );
};

const compareLinkKinds = (index: Index, folder: string, what: string) => {
  const links = index.entries.flatMap((entry) => (entry.type === "link" ? [entry] : []));
  const kinds = windowsLinkKinds(links.map((entry) => join(folder, entry.path)));
  const wrong = links.filter((entry) => kinds.get(join(folder, entry.path)) !== entry.dir);
  if (wrong.length > 0)
    fail(
      `${what}: ${wrong.length} of ${links.length} links have another own kind than the index gives, the first: ${wrong[0]?.path}`,
    );
  console.log(`${what}: ${links.length} links have the own kind that the index gives`);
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
  const fd = openSync(join(dist, names.blob), "r");
  blobFd = fd;
  const readBlob: ReadBlob = async (offset, length) => {
    const bytes = Buffer.alloc(length);
    return bytes.subarray(0, readSync(fd, bytes, 0, length, offset));
  };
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
  if (process.platform === "win32") {
    compareLinkKinds(index, archive, "the archive");
    compareLinkKinds(index, fresh, "rebuilt with nothing installed");
  }
  console.log(
    `${nothing.requests} requests, ${nothing.blobBytes} bytes of blob, ${nothing.fetched} files from the blob`,
  );
} catch (error) {
  console.error(`verify-blob: ${error instanceof Mismatch ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  if (blobFd !== undefined) closeSync(blobFd);
  rmSync(work, { recursive: true, force: true });
}
