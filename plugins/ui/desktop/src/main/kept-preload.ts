import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

// A window reads its preload script again at each reload, and the page folder it came from is removed two
// starts of pico later. So the window runs a copy in `into`, named by its content. The copies are never
// removed, since another app on the same user data folder may still run one.
export const keptPreload = async (from: string, into: string) => {
  const bytes = await readFile(from);
  const path = join(into, `${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}.cjs`);
  if (
    await stat(path).then(
      () => true,
      () => false,
    )
  )
    return path;
  await mkdir(into, { recursive: true });
  const temporary = `${path}.${process.pid}`;
  await writeFile(temporary, bytes);
  await rename(temporary, path);
  return path;
};
