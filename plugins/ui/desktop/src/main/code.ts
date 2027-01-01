import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mainFile, preloadFile } from "../window-files.ts";

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// Names the window code in a folder by what its two files hold, and not by what a page.json says they hold.
// Undefined when either file cannot be read.
export const codeIn = (dir: string) => {
  try {
    return `${sha256(readFileSync(join(dir, mainFile)))}:${sha256(readFileSync(join(dir, preloadFile)))}`;
  } catch {
    return undefined;
  }
};
