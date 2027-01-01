import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

// A window reads its preload script again at each reload, and the page folder it came from is removed two
// starts of pico later. So the window runs a copy named by its content, kept in `into` while the window
// code that made it runs.
export const keptPreload = async (from: string, into: string) => {
  const bytes = await readFile(from);
  const name = `${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}.cjs`;
  await mkdir(into, { recursive: true });
  const temporary = join(into, `.${process.pid}-${name}`);
  await writeFile(temporary, bytes);
  await rename(temporary, join(into, name));
  for (const other of await readdir(into))
    if (other !== name) await rm(join(into, other), { force: true });
  return join(into, name);
};
