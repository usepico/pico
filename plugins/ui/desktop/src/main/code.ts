import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { mainFile, preloadFile } from "../window-files.ts";

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// Names the window code in a folder by what its two files hold, and not by what a page.json says they hold.
export const codeIn = async (dir: string) =>
  `${sha256(await readFile(join(dir, mainFile)))}:${sha256(await readFile(join(dir, preloadFile)))}`;
