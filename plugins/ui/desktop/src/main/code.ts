import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { layerPreloadFile, mainFile, preloadFile } from "../window-files.ts";

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// Names the window code in a folder by what its three files hold, and not by what a page.json says they hold.
// Undefined when any file cannot be read.
export const codeIn = (dir: string) => {
  try {
    return [mainFile, preloadFile, layerPreloadFile]
      .map((file) => sha256(readFileSync(join(dir, file))))
      .join(":");
  } catch {
    return undefined;
  }
};
