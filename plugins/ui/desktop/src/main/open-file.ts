import { constants } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { OpenAnswer } from "../launch.ts";
import { headBytes, runsByContent, runsByName } from "./runs.ts";

export interface System {
  readonly openPath: (path: string) => Promise<string>;
  readonly showItemInFolder: (path: string) => void;
}

const head = async (file: string) => {
  const handle = await fs.open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(new Uint8Array(headBytes), 0, headBytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};

const failed = (reason: string): OpenAnswer => ({ _tag: "Failed", reason });

// Judges the file itself on every ask, and opens or shows exactly the path it judged. A file that the system
// could run is shown in its folder instead.
export const openFile =
  (system: System, platform: NodeJS.Platform) =>
  async (asked: unknown): Promise<OpenAnswer> => {
    const kind = platform === "win32" ? path.win32 : path.posix;
    if (typeof asked !== "string" || !kind.isAbsolute(asked))
      return failed("the path is not absolute");
    // A colon after the drive names an NTFS stream, not a file.
    if (
      platform === "win32" &&
      asked
        .replace(/^\\\\\?\\/, "")
        .replace(/^[a-z]:/i, "")
        .includes(":")
    )
      return failed("the path names a data stream");
    const real = await fs.realpath(asked).catch((error: unknown) => error);
    if (typeof real !== "string")
      return failed(
        real instanceof Error &&
          "code" in real &&
          (real.code === "ENOENT" || real.code === "ENOTDIR")
          ? "it no longer exists"
          : "it cannot be read",
      );
    try {
      const stat = await fs.stat(real);
      if (!stat.isFile()) return failed("it is not a file");
      const runs =
        (platform !== "win32" &&
          (stat.mode & (constants.S_IXUSR | constants.S_IXGRP | constants.S_IXOTH)) !== 0) ||
        runsByName(platform, kind.basename(real)) ||
        runsByContent(platform, await head(real));
      if (runs) {
        system.showItemInFolder(real);
        return { _tag: "ShownInFolder" };
      }
    } catch {
      return failed("it cannot be read");
    }
    const refused = await system.openPath(real).catch(() => "failed");
    return refused === ""
      ? { _tag: "Opened" }
      : failed("the system found no app for it, or could not start the app");
  };
