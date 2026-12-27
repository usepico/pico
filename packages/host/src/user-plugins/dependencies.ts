import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Result from "effect/Result";
import { parsedJson } from "../parsed-json.ts";
import { folderNames, isNotFound, userPluginsDir } from "./user-folders.ts";

// The fields `bun install` installs from.
const fields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

export interface DependencyFolder {
  // From the home, such as user/plugins/when.
  readonly folder: string;
  readonly dir: string;
  // Whether package.json lists a package, or why it could not be read.
  readonly lists: Result.Result<boolean, string>;
}

export const listedPackages = (manifest: unknown): ReadonlySet<string> =>
  new Set(
    typeof manifest === "object" && manifest !== null
      ? fields.flatMap((field) => {
          const listed: unknown = Reflect.get(manifest, field);
          return typeof listed === "object" && listed !== null ? Object.keys(listed) : [];
        })
      : [],
  );

// The folders of the home's user/plugins/ that have a package.json, whatever pico.toml says of them.
export const dependencyFolders = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const names = yield* fs
      .readDirectory(`${home}/${userPluginsDir}`)
      .pipe(Effect.catchIf(isNotFound, () => Effect.succeed([])));
    const found = yield* Effect.forEach(folderNames(names), (name) => {
      const folder = `${userPluginsDir}/${name}`;
      const path = `${home}/${folder}`;
      const row = (lists: Result.Result<boolean, string>, dir = path): DependencyFolder => ({
        folder,
        dir,
        lists,
      });
      return Effect.gen(function* () {
        const dir = yield* fs.realPath(path);
        if ((yield* fs.stat(dir)).type !== "Directory") return undefined;
        const text = yield* fs
          .readFileString(`${dir}/package.json`)
          .pipe(Effect.catchIf(isNotFound, () => Effect.undefined));
        if (text === undefined) return undefined;
        const json = parsedJson(text);
        return row(
          Result.isFailure(json)
            ? Result.fail(`package.json: ${json.failure}`)
            : Result.succeed(listedPackages(json.success).size > 0),
          dir,
        );
      }).pipe(
        Effect.catch((error) =>
          Effect.succeed(
            row(
              Result.fail(
                isNotFound(error) ? "it is a link to a folder that does not exist" : error.message,
              ),
            ),
          ),
        ),
      );
    });
    return found.filter((row) => row !== undefined);
  });
