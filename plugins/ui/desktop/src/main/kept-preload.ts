import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// A window reads its preload script again at each reload, and the page folder it came from is removed two
// starts of pico later. So the window runs a copy in `into`, named by its content. The copies are never
// removed, since another app on the same user data folder may still run one.
export const keptPreload = (from: string, into: string) => {
  const bytes = readFileSync(from);
  const path = join(into, `${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}.cjs`);
  if (existsSync(path)) return path;
  mkdirSync(into, { recursive: true });
  const temporary = `${path}.${process.pid}`;
  writeFileSync(temporary, bytes);
  renameSync(temporary, path);
  return path;
};
