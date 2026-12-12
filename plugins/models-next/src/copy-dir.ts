import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

// A crash between writing the copy and deleting it would leave omp's logins in pico's data dir.
export const clear = (fs: FileSystem.FileSystem, dir: string) =>
  Effect.flatMap(fs.readDirectory(dir), (names) =>
    Effect.forEach(names, (name) => fs.remove(`${dir}/${name}`, { recursive: true, force: true }), {
      discard: true,
    }),
  );

// chmod, readDirectory and writeFile follow a link that stands in the directory's place, out of
// pico's data; lstat and remove act on the link itself.
export const ownDir = (fs: FileSystem.FileSystem, dir: string) =>
  Effect.gen(function* () {
    const entry = yield* fs.lstat(dir).pipe(
      Effect.map(Option.some),
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeedNone,
      ),
    );
    if (Option.isSome(entry) && entry.value.type !== "Directory") yield* fs.remove(dir);
    yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
    yield* fs.chmod(dir, 0o700);
    yield* clear(fs, dir);
  });
