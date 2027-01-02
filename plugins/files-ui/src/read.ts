import { ActionFailed } from "@usepico/kernel-api";
import { openFile, reasonOf } from "./disk.ts";
import { relativeReason, resolvePath } from "./paths.ts";
import { ContentHash, type HeldBytes, type ReadAnswer } from "./schemas.ts";

const answerFor = (bytes: Uint8Array, offset: number, known: HeldBytes | undefined): ReadAnswer => {
  const hasher = new Bun.CryptoHasher("sha256");
  const prefix = known !== undefined && known.length <= bytes.length ? known : undefined;
  if (prefix === undefined) hasher.update(bytes);
  else hasher.update(bytes.subarray(0, prefix.length));
  const held = prefix !== undefined && hasher.copy().digest("hex") === prefix.hash;
  if (prefix !== undefined) hasher.update(bytes.subarray(prefix.length));
  const hash = ContentHash.make(hasher.digest("hex"));
  if (!held) return { hash, from: offset, data: bytes };
  return prefix.length === bytes.length
    ? { hash }
    : { hash, from: offset + prefix.length, data: bytes.slice(prefix.length) };
};

export const readBytes = async (
  home: string,
  given: string,
  offset: number,
  length: number,
  known: HeldBytes | undefined,
) => {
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
      return answerFor(bytes.subarray(0, filled), offset, known);
    } finally {
      await handle.close();
    }
  } catch (error) {
    throw ActionFailed.failed(`cannot read ${given}: ${reasonOf(error)}`);
  }
};
