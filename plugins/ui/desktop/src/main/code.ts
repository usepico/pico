import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { mainFile, preloadFile } from "../window-files.ts";

// Names window code by the hashes of its two files, as page/<id>/page.json lists them.
export const codeName = (hashes: Readonly<Record<string, string>>) =>
  `${hashes[mainFile]}:${hashes[preloadFile]}`;

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export const codeIn = async (dir: string) =>
  codeName({
    [mainFile]: sha256(await readFile(join(dir, mainFile))),
    [preloadFile]: sha256(await readFile(join(dir, preloadFile))),
  });
