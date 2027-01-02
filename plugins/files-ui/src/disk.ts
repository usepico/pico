// oxlint-disable import/no-nodejs-modules -- a folder is watched with fs.watch, which reports a missing file name and an error that effect's FileSystem hides.
// @effect-diagnostics nodeBuiltinImport:off
import { constants, type Stats } from "node:fs";
import { open } from "node:fs/promises";
import { system } from "./following/system.ts";
import { dimensionsOf, isPdf, pictureType } from "./picture.ts";
import type { Dimensions, FileState } from "./schemas.ts";

export const reasonOf = (error: unknown) => {
  const { code, message } = error as { readonly code?: string; readonly message?: string };
  if (code === "EACCES" || code === "EPERM") return "permission denied";
  if (code === "ELOOP") return "too many levels of symbolic links";
  return (message ?? String(error)).replace(/^[A-Z0-9]+: /u, "").replace(/, \w+ '.*'$/u, "");
};

const isGone = (error: unknown) =>
  (error as { readonly code?: string }).code === "ENOENT" ||
  (error as { readonly code?: string }).code === "ENOTDIR";

const headLength = 8192;
const longHeadLength = 256 * 1024;

const notAFile = "it is a pipe, a socket or a device";

const contentOf = (head: Uint8Array) =>
  pictureType(head) !== undefined ? "image" : isPdf(head) || head.includes(0) ? "binary" : "text";

// A pipe has no end to open it for, so a file is opened without waiting and checked on the descriptor.
export const openFile = async (path: string) => {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  const stats = await handle.stat();
  return { handle, stats };
};

export interface Known {
  readonly version: string;
  readonly content: "text" | "image" | "binary";
  readonly dimensions: Dimensions | undefined;
}

const versionOf = ({ dev, ino, size, mtimeMs, ctimeMs }: Stats) =>
  `${dev}:${ino}:${size}:${mtimeMs}:${ctimeMs}`;

export const describe = async (
  path: string,
  known: Known | undefined,
): Promise<{ readonly state: FileState; readonly known: Known | undefined }> => {
  try {
    const stats = await system.stat(path);
    if (stats.isDirectory()) return { state: found({ kind: "directory", path }), known: undefined };
    if (!stats.isFile())
      return { state: { _tag: "Unreadable", reason: notAFile }, known: undefined };
    const version = versionOf(stats);
    const { content, dimensions } = known?.version === version ? known : await looked(path);
    const { size, mtimeMs } = stats;
    return {
      state: found({
        kind: "file",
        path,
        size,
        mtime: mtimeMs,
        version,
        content,
        ...(dimensions === undefined ? {} : { dimensions }),
      }),
      known: { version, content, dimensions },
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

const head = async (path: string, length: number) => {
  const { handle, stats } = await openFile(path);
  try {
    if (!stats.isFile()) throw new Error(notAFile);
    const bytes = new Uint8Array(length);
    const { bytesRead } = await handle.read(bytes, 0, length, 0);
    return bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};

const looked = async (path: string) => {
  const first = await head(path, headLength);
  const content: Known["content"] = contentOf(first);
  const dimensions =
    content === "binary"
      ? undefined
      : await dimensionsOf(path, first, () => head(path, longHeadLength));
  return { content, dimensions };
};

export const sameState = (a: FileState | undefined, b: FileState) =>
  JSON.stringify(a) === JSON.stringify(b);
