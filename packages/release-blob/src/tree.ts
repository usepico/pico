// @effect-diagnostics nodeBuiltinImport:off
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, readlinkSync, statSync } from "node:fs";
import { join } from "node:path";
import { ReleaseBlobError } from "./error.ts";

export type Scanned =
  | { readonly path: string; readonly type: "dir"; readonly mode: number }
  | {
      readonly path: string;
      readonly type: "file";
      readonly mode: number;
      readonly size: number;
      readonly absolute: string;
    }
  | {
      readonly path: string;
      readonly type: "link";
      readonly target: string;
      readonly dir: boolean;
    };

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// A link is recorded and never entered: node_modules/.bun links back into itself, so a walk that followed
// links would not end.
const scanInto = (absolute: string, path: string, into: Scanned[]): void => {
  const stat = lstatSync(absolute);
  const mode = stat.mode & 0o777;
  if (stat.isSymbolicLink()) {
    const read = readlinkSync(absolute);
    const target = process.platform === "win32" ? read.replaceAll("\\", "/") : read;
    into.push({
      path,
      type: "link",
      target,
      dir: statSync(absolute, { throwIfNoEntry: false })?.isDirectory() ?? false,
    });
  } else if (stat.isDirectory()) {
    into.push({ path, type: "dir", mode });
    for (const name of readdirSync(absolute).toSorted(byName))
      scanInto(join(absolute, name), `${path}/${name}`, into);
  } else if (stat.isFile()) {
    into.push({ path, type: "file", mode, size: stat.size, absolute });
  } else {
    throw new ReleaseBlobError(path, "is not a file, a folder or a link");
  }
};

// Every entry of the folder `dir`, as `root` and the paths below it, parents before their children.
export const scanTree = (dir: string, root: string): ReadonlyArray<Scanned> => {
  const into: Scanned[] = [];
  scanInto(dir, root, into);
  return into;
};

// One line for each entry of the folder `dir`: its path, kind and mode, and the SHA-256 of a file's bytes or a link's
// target. Two folders hold the same when their descriptions are equal.
export const describeTree = (dir: string, root: string): ReadonlyArray<string> =>
  scanTree(dir, root).map((entry) =>
    entry.type === "file"
      ? `${entry.path} file ${entry.mode.toString(8)} ${createHash("sha256").update(readFileSync(entry.absolute)).digest("hex")}`
      : entry.type === "dir"
        ? `${entry.path} dir ${entry.mode.toString(8)}`
        : `${entry.path} link ${entry.dir ? "dir" : "file"} ${entry.target}`,
  );
