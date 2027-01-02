// @effect-diagnostics nodeBuiltinImport:off
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { Index } from "./index-format.ts";
import { scanTree } from "./tree.ts";

// What each entry of a folder is, without its mode: a file by its SHA-256, a link by its target.
const states = (entries: ReadonlyArray<{ readonly path: string; readonly state: string }>) =>
  new Map(entries.map(({ path, state }) => [path, state]));

// The paths under the top folder `prefix` where `dir` does not hold what the index holds: a path that is missing,
// extra or of another kind, a file whose bytes differ, a link to another target. Modes are not compared, since an
// unpacking tool may mask them. A missing `dir` differs in every path.
export const differences = (index: Index, prefix: string, dir: string): ReadonlyArray<string> => {
  const wanted = states(
    index.entries
      .filter((entry) => entry.path === prefix || entry.path.startsWith(`${prefix}/`))
      .map((entry) => ({
        path: entry.path,
        state:
          entry.type === "file"
            ? `file ${index.blobs[entry.blob]?.sha256 ?? ""}`
            : entry.type === "link"
              ? `link ${entry.target}`
              : "dir",
      })),
  );
  const held = states(
    existsSync(dir)
      ? scanTree(dir, prefix).map((entry) => ({
          path: entry.path,
          state:
            entry.type === "file"
              ? `file ${createHash("sha256").update(readFileSync(entry.absolute)).digest("hex")}`
              : entry.type === "link"
                ? `link ${entry.target}`
                : "dir",
        }))
      : [],
  );
  return [...new Set([...wanted.keys(), ...held.keys()])]
    .filter((path) => wanted.get(path) !== held.get(path))
    .toSorted();
};
