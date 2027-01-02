import { ActionFailed } from "@usepico/kernel-api";
import { openFile, reasonOf } from "../disk.ts";
import { relativeReason, resolvePath } from "../paths.ts";
import type { CountAnswer, HeldBytes } from "../schemas.ts";

type FileHandle = Awaited<ReturnType<typeof openFile>>["handle"];

const piece = 4 * 1024 * 1024;

const breaksOf = (bytes: Uint8Array) => {
  let breaks = 0;
  for (let at = bytes.indexOf(10); at !== -1; at = bytes.indexOf(10, at + 1)) breaks++;
  return breaks;
};

const readAt = async (handle: FileHandle, at: number, length: number) => {
  const bytes = new Uint8Array(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(bytes, filled, length - filled, at + filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return bytes.subarray(0, filled);
};

// Counts in pieces, so that the daemon serves others between them, and stops at the first piece after the
// signal aborted.
export const breaksIn = async (
  handle: FileHandle,
  from: number,
  to: number,
  signal: AbortSignal,
) => {
  let breaks = 0;
  for (let at = from; at < to; at += piece) {
    signal.throwIfAborted();
    const bytes = await readAt(handle, at, Math.min(piece, to - at));
    if (bytes.length === 0) break;
    breaks += breaksOf(bytes);
  }
  signal.throwIfAborted();
  return breaks;
};

const hashHeld = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

const holds = async (handle: FileHandle, at: number, held: HeldBytes) => {
  const bytes = await readAt(handle, at, held.length);
  return bytes.length === held.length && hashHeld(bytes) === held.hash;
};

export const countBreaks = async (
  home: string,
  given: string,
  before: number,
  part: HeldBytes,
  since: (HeldBytes & { readonly offset: number }) | undefined,
  signal: AbortSignal,
): Promise<CountAnswer> => {
  const path = resolvePath(home, given);
  if (path === undefined) throw ActionFailed.failed(`cannot read ${given}: ${relativeReason}`);
  try {
    const { handle, stats } = await openFile(path);
    try {
      if (stats.isDirectory()) throw new Error("it is a folder");
      if (!stats.isFile()) throw new Error("it is a pipe, a socket or a device");
      const start = since !== undefined && since.offset <= before ? since : undefined;
      const from =
        start !== undefined && (await holds(handle, start.offset, start)) ? start.offset : 0;
      const breaks = await breaksIn(handle, from, before, signal);
      if (!(await holds(handle, before, part))) return { changed: true };
      if (from > 0 && start !== undefined && !(await holds(handle, start.offset, start)))
        return { from: 0, breaks: await breaksIn(handle, 0, before, signal) };
      return { from, breaks };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof ActionFailed) throw error;
    throw ActionFailed.failed(`cannot read ${given}: ${reasonOf(error)}`);
  }
};
