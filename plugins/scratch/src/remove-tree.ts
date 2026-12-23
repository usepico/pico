import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as PlatformError from "effect/PlatformError";

// fs.remove alone fails with ENOTEMPTY on a 0555 directory that holds a file, and an interrupt does not stop it.
export const removeTree = (
  fs: FileSystem.FileSystem,
  path: string,
  type: FileSystem.File.Type,
): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.andThen(
    type === "Directory" ? emptied(fs, path) : Effect.void,
    fs.remove(path, { recursive: true, force: true }),
  );

const emptied = (fs: FileSystem.FileSystem, directory: string) =>
  Effect.gen(function* () {
    yield* fs.chmod(directory, 0o700);
    yield* Effect.forEach(
      yield* fs.readDirectoryEntries(directory),
      ({ name, type }) => removeTree(fs, `${directory}/${name}`, type),
      { concurrency: 8, discard: true },
    );
  }).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.void));
