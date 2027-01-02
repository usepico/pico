// @effect-diagnostics nodeBuiltinImport:off
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readdirSync, type Stats } from "node:fs";
import { join } from "node:path";

export const hashFile = async (path: string): Promise<string> => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
};

// Only readable regular files of a release matter for reuse, so whatever else an installed folder holds, such as a
// link to itself, a pipe or a folder that cannot be entered, is skipped. A folder that is missing holds nothing.
const regularFiles = (
  dir: string,
  sizes: ReadonlySet<number>,
): ReadonlyArray<{ readonly absolute: string }> => {
  const found: { absolute: string }[] = [];
  const walk = (folder: string): void => {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      return;
    }
    for (const name of names) {
      const absolute = join(folder, name);
      let stat: Stats;
      try {
        stat = lstatSync(absolute);
      } catch {
        continue;
      }
      if (stat.isDirectory()) walk(absolute);
      else if (stat.isFile() && sizes.has(stat.size)) found.push({ absolute });
    }
  };
  walk(dir);
  return found;
};

export const installedFiles = async (
  dirs: ReadonlyArray<string>,
  sizes: ReadonlySet<number>,
): Promise<ReadonlyMap<string, string>> => {
  const found = new Map<string, string>();
  for (const dir of dirs)
    for (const scanned of regularFiles(dir, sizes)) {
      const sha256 = await hashFile(scanned.absolute).catch(() => undefined);
      if (sha256 !== undefined && !found.has(sha256)) found.set(sha256, scanned.absolute);
    }
  return found;
};
