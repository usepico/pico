import { ActionFailed } from "@usepico/kernel-api";
import { openFile, reasonOf } from "./disk.ts";
import { relativeReason, resolvePath } from "./paths.ts";

export const readBytes = async (home: string, given: string, offset: number, length: number) => {
  const path = resolvePath(home, given);
  if (path === undefined) throw ActionFailed.failed(`cannot read ${given}: ${relativeReason}`);
  try {
    const { handle, stats } = await openFile(path);
    try {
      if (stats.isDirectory()) throw new Error("it is a folder");
      if (!stats.isFile()) throw new Error("it is a pipe, a socket or a device");
      const bytes = new Uint8Array(Math.max(0, Math.min(length, stats.size - offset)));
      let filled = 0;
      while (filled < bytes.length) {
        const { bytesRead } = await handle.read(
          bytes,
          filled,
          bytes.length - filled,
          offset + filled,
        );
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      return bytes.subarray(0, filled);
    } finally {
      await handle.close();
    }
  } catch (error) {
    throw ActionFailed.failed(`cannot read ${given}: ${reasonOf(error)}`);
  }
};
