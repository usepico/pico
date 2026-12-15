import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { Found } from "./block.ts";

const fileName = "AGENTS.md";

// git's is_git_directory: a valid HEAD in the git directory, and objects and refs directories in
// its common one.
const isGitDirectory = (gitDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const head = yield* fs.readFileString(path.join(gitDir, "HEAD"));
    if (!/^(?:ref:\s*refs\/|[0-9a-f]{40})/u.test(head)) return false;
    const common = yield* fs.readFileString(path.join(gitDir, "commondir")).pipe(
      Effect.map((text) => path.resolve(gitDir, text.trim())),
      Effect.orElseSucceed(() => gitDir),
    );
    const isDirectory = (name: string) =>
      Effect.map(fs.stat(path.join(common, name)), (info) => info.type === "Directory");
    return (yield* isDirectory("objects")) && (yield* isDirectory("refs"));
  });

const isRepositoryRoot = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dotGit = path.join(dir, ".git");
    if ((yield* fs.stat(dotGit)).type === "Directory") return yield* isGitDirectory(dotGit);
    const link = yield* fs.readFileString(dotGit);
    return link.startsWith("gitdir: ")
      ? yield* isGitDirectory(path.resolve(dir, link.slice("gitdir: ".length).trim()))
      : false;
  }).pipe(Effect.orElseSucceed(() => false));

// pico/files' rule for a session's cwd: `~` and `~/…` start at home, and a relative one has no place.
const placeOf = (home: string, cwd: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const anchored =
      cwd === "~" || cwd.startsWith("~/")
        ? `${home}${cwd.slice(1)}`
        : path.isAbsolute(cwd)
          ? cwd
          : undefined;
    if (anchored === undefined) return undefined;
    const normalized = path.resolve(anchored);
    return yield* fs.realPath(normalized).pipe(Effect.orElseSucceed(() => normalized));
  });

const projectDirs = Effect.fnUntraced(function* (home: string, cwd: string) {
  const path = yield* Path.Path;
  const place = yield* placeOf(home, cwd);
  if (place === undefined) return [];
  const walked: Array<string> = [];
  for (let dir = place; ; dir = path.dirname(dir)) {
    walked.unshift(dir);
    if (yield* isRepositoryRoot(dir)) return walked;
    if (path.dirname(dir) === dir) return [place];
  }
});

const foundAt = (file: string, warn: (message: string) => Effect.Effect<void>) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(file)).pipe(
    Effect.map((text): Found | undefined =>
      text.trim() === "" ? undefined : { path: file, text },
    ),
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
  { home, userFile }: { readonly home: string; readonly userFile: string | undefined },
  cwd: string,
  warn: (message: string) => Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const user = userFile === undefined ? undefined : yield* foundAt(userFile, warn);
    const project = yield* Effect.forEach(yield* projectDirs(home, cwd), (dir) =>
      foundAt(path.join(dir, fileName), warn),
    );
    return { user, project: project.filter((found) => found !== undefined) };
  }).pipe(Effect.provide([BunFileSystem.layer, BunPath.layer]));
