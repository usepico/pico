import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as PlatformError from "effect/PlatformError";

const unlock = (
  fs: FileSystem.FileSystem,
  path: string,
): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.gen(function* () {
    if ((yield* fs.lstat(path)).type !== "Directory") return;
    yield* fs.chmod(path, 0o700);
    for (const { name } of yield* fs.readDirectoryEntries(path))
      yield* unlock(fs, `${path}/${name}`);
  });

export const removeTree = (fs: FileSystem.FileSystem, path: string) => {
  const remove = fs.remove(path, { recursive: true, force: true });
  const unlocked = () => Effect.andThen(unlock(fs, path), remove);
  // fs.rm fails with EACCES or ENOTEMPTY on a directory whose mode keeps it from the files inside.
  return remove.pipe(
    Effect.catchReasons("PlatformError", {
      PermissionDenied: unlocked,
      DirectoryNotEmpty: unlocked,
    }),
  );
};
