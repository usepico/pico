import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { imageFormat, signatureLength } from "@usepico/images/api";
import { ActionFailed } from "@usepico/kernel-api";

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

const headOf = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* fs.open(path);
    return Option.getOrElse(yield* file.readAlloc(signatureLength), () => new Uint8Array());
  }).pipe(
    Effect.scoped,
    Effect.provide(BunFileSystem.layer),
    Effect.orElseSucceed(() => undefined),
  );

export const unreadable = Effect.fnUntraced(function* (path: string, shown: string) {
  const kind = yield* kindOf(path);
  const head = kind === "file" ? yield* headOf(path) : undefined;
  const image = head === undefined ? undefined : imageFormat(head);
  if (image !== undefined)
    return yield* ActionFailed.failed(`${shown} cannot be read as text: it is a ${image} image.`);
  return yield* ActionFailed.failed(
    kind === "missing"
      ? `${shown} does not exist. Check the path: a relative path starts at the working directory, and \`~/\` starts at the home directory.`
      : kind === "directory"
        ? `${shown} is a directory. Give the path of a file in it.`
        : kind === "special"
          ? `${shown} is not a regular file: it is a device, a FIFO or a socket.`
          : `${shown} cannot be read as text: it is binary, or it is not readable.`,
  );
});
