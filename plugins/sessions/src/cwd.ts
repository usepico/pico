import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

export const isDirectory = (cwd: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    if (!path.isAbsolute(cwd)) return false;
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.stat(cwd).pipe(
      Effect.map(({ type }) => type === "Directory"),
      Effect.orElseSucceed(() => false),
    );
  }).pipe(Effect.provide([BunFileSystem.layer, BunPath.layer]));
