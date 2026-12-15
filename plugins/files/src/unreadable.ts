import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { ActionFailed } from "@pico/kernel-api";

// pi-natives keeps the text of a file up to 4 MiB; past that it records only its tag.
const snapshotLimit = 4 * 1024 * 1024;

export type Kind = "missing" | "directory" | "file" | "special" | "other";

export const kindOf = (path: string): Effect.Effect<Kind> =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map((info): Kind =>
      info.type === "File" ? "file" : info.type === "Directory" ? "directory" : "special",
    ),
    Effect.catch((error) =>
      Effect.succeed<Kind>(error.reason._tag === "NotFound" ? "missing" : "other"),
    ),
    Effect.provide(BunFileSystem.layer),
  );

const ascii = (text: string) => Array.from(text, (char) => char.charCodeAt(0));

const imageSignatures: ReadonlyArray<readonly [string, ReadonlyArray<number | undefined>]> = [
  ["PNG", [0x89, ...ascii("PNG\r\n"), 0x1a, 0x0a]],
  ["JPEG", [0xff, 0xd8, 0xff]],
  ["GIF", ascii("GIF87a")],
  ["GIF", ascii("GIF89a")],
  ["WebP", [...ascii("RIFF"), undefined, undefined, undefined, undefined, ...ascii("WEBP")]],
];

const headOf = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* fs.open(path);
    const info = yield* file.stat;
    const head = yield* file.readAlloc(12);
    return { size: Number(info.size), head: Option.getOrElse(head, () => new Uint8Array()) };
  }).pipe(
    Effect.scoped,
    Effect.provide(BunFileSystem.layer),
    Effect.orElseSucceed(() => undefined),
  );

const imageIn = (head: Uint8Array) =>
  imageSignatures.find(([, signature]) =>
    signature.every((byte, index) => byte === undefined || head[index] === byte),
  )?.[0];

export const imageOf = (path: string) =>
  Effect.map(headOf(path), (opened) => (opened === undefined ? undefined : imageIn(opened.head)));

export const imageFailure = (shown: string, image: string) =>
  ActionFailed.failed(`${shown} cannot be read as text: it is a ${image} image.`);

export const unreadable = Effect.fnUntraced(function* (path: string, shown: string) {
  const kind = yield* kindOf(path);
  const opened = kind === "file" ? yield* headOf(path) : undefined;
  const image = opened === undefined ? undefined : imageIn(opened.head);
  if (image !== undefined) return yield* imageFailure(shown, image);
  return yield* ActionFailed.failed(
    kind === "missing"
      ? `${shown} does not exist. Check the path: a relative path starts at the working directory, and \`~/\` starts at the home directory.`
      : kind === "directory"
        ? `${shown} is a directory. Give the path of a file in it.`
        : kind === "special"
          ? `${shown} is not a regular file: it is a device, a FIFO or a socket.`
          : opened !== undefined && opened.size > snapshotLimit
            ? `${shown} is larger than ${snapshotLimit / 1024 / 1024} MiB, too large to read.`
            : `${shown} cannot be read as text: it is binary, or it is not readable.`,
  );
});
