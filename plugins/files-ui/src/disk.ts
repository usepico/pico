// @effect-diagnostics nodeBuiltinImport:off
import { constants, type Stats } from "node:fs";
import { open, stat } from "node:fs/promises";
import { imageFormat, signatureLength } from "@usepico/images/api";
import type { FileState } from "./schemas.ts";

export const reasonOf = (error: unknown) => {
  const { code, message } = error as { readonly code?: string; readonly message?: string };
  if (code === "EACCES" || code === "EPERM") return "permission denied";
  if (code === "ELOOP") return "too many levels of symbolic links";
  return (message ?? String(error)).replace(/^[A-Z0-9]+: /u, "").replace(/, \w+ '.*'$/u, "");
};

export const isGone = (error: unknown) =>
  (error as { readonly code?: string }).code === "ENOENT" ||
  (error as { readonly code?: string }).code === "ENOTDIR";

const headLength = 8192;

const notAFile = "is a pipe, a socket or a device, not a file or a folder";

const contentOf = (head: Uint8Array) =>
  imageFormat(head.subarray(0, signatureLength)) !== undefined
    ? "image"
    : head.includes(0)
      ? "binary"
      : "text";

// A pipe has no end to open it for, so a file is opened without waiting and checked on the descriptor.
export const openFile = async (path: string) => {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  const stats = await handle.stat();
  return { handle, stats };
};

export interface Known {
  readonly fingerprint: string;
  readonly content: "text" | "image" | "binary";
}

const fingerprintOf = ({ ino, size, mtimeMs }: Stats) => `${ino}:${size}:${mtimeMs}`;

export const describe = async (
  path: string,
  known: Known | undefined,
): Promise<{ readonly state: FileState; readonly known: Known | undefined }> => {
  try {
    const stats = await stat(path);
    if (stats.isDirectory()) return { state: found({ kind: "directory", path }), known: undefined };
    if (!stats.isFile()) return { state: { _tag: "Unreadable", reason: notAFile }, known: undefined };
    const fingerprint = fingerprintOf(stats);
    const content =
      known?.fingerprint === fingerprint
        ? known.content
        : contentOf(await head(path));
    const { size, mtimeMs } = stats;
    return {
      state: found({ kind: "file", path, size, mtime: mtimeMs, content }),
      known: { fingerprint, content },
    };
  } catch (error) {
    return {
      state: isGone(error) ? { _tag: "Missing" } : { _tag: "Unreadable", reason: reasonOf(error) },
      known: undefined,
    };
  }
};

const found = (file: Extract<FileState, { _tag: "Found" }>["file"]): FileState => ({
  _tag: "Found",
  file,
});

const head = async (path: string) => {
  const { handle, stats } = await openFile(path);
  try {
    if (!stats.isFile()) throw new Error(notAFile);
    const bytes = new Uint8Array(headLength);
    const { bytesRead } = await handle.read(bytes, 0, headLength, 0);
    return bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};
