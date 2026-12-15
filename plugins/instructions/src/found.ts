import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { Found } from "./block.ts";

const fileName = "AGENTS.md";

const projectDirs = Effect.fnUntraced(function* (cwd: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!path.isAbsolute(cwd)) return [];
  const walked: Array<string> = [];
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    walked.unshift(dir);
    if (yield* fs.exists(path.join(dir, ".git")).pipe(Effect.orElseSucceed(() => false)))
      return walked;
    if (path.dirname(dir) === dir) return [cwd];
  }
});

const foundAt = (file: string, warn: (message: string) => Effect.Effect<void>) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(file)).pipe(
    Effect.map((read): Found | undefined => {
      const text = read.trimEnd();
      return text === "" ? undefined : { path: file, text };
    }),
    Effect.catch((error) =>
      error.reason._tag === "NotFound"
        ? Effect.undefined
        : Effect.as(
            warn(
              `unable to access '${file}': ${error.reason._tag}; leaving it out of the instructions`,
            ),
            undefined,
          ),
    ),
  );

export const foundFiles = (
  userFile: string | undefined,
  cwd: string,
  warn: (message: string) => Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const user = userFile === undefined ? undefined : yield* foundAt(userFile, warn);
    const project = yield* Effect.forEach(yield* projectDirs(cwd), (dir) =>
      foundAt(path.join(dir, fileName), warn),
    );
    return { user, project: project.filter((found) => found !== undefined) };
  }).pipe(Effect.provide([BunFileSystem.layer, BunPath.layer]));
