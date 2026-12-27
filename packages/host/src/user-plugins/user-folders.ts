import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as PlatformError from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaParser from "effect/SchemaParser";
import { messageOf } from "../issue-message.ts";
import { isPackageName } from "../package-name.ts";
import { describedAs } from "../own-plugins.ts";
import { parsedJson } from "../parsed-json.ts";

export const userPluginsDir = "user/plugins";

export const folderNames = (names: ReadonlyArray<string>) =>
  names.filter((name) => !name.startsWith(".") && name !== "node_modules").toSorted();

export interface UserPlugin {
  readonly dir: string;
  readonly main: string;
  readonly ui: string | undefined;
}

export interface UserFolder {
  // From the home, such as user/plugins/when.
  readonly folder: string;
  // The folder again, when its package.json gives no name.
  readonly package: string;
  readonly description: string | undefined;
  readonly plugin: Result.Result<UserPlugin, string>;
}

const Named = Schema.Struct({
  name: Schema.String,
  description: Schema.optionalKey(Schema.Unknown),
});

const Exports = Schema.Struct({ exports: Schema.Record(Schema.String, Schema.Unknown) });

const isEntryPath = (entry: unknown): entry is string =>
  typeof entry === "string" &&
  /^\.\/.+(?<!\.d)\.tsx?$/u.test(entry) &&
  !entry.split("/").includes("..");

export const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

const entryOf = (dir: string, key: "." | "./ui", entry: unknown) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (!isEntryPath(entry))
      return yield* Effect.fail(
        `package.json: exports["${key}"] must be the path of a .ts or .tsx file in the folder, such as "./src/index.ts"`,
      );
    const path = `${dir}/${entry.slice(2)}`;
    const isFile = yield* fs.stat(path).pipe(
      Effect.map(({ type }) => type === "File"),
      Effect.orElseSucceed(() => false),
    );
    return isFile
      ? path
      : yield* Effect.fail(`package.json: exports["${key}"] is ${entry}, which is not a file`);
  });

const pluginIn = (dir: string, manifest: unknown) =>
  Effect.gen(function* () {
    const decoded = SchemaParser.decodeUnknownResult(Exports)(manifest);
    const exports = Result.isSuccess(decoded) ? decoded.success.exports : {};
    const main = yield* entryOf(dir, ".", exports["."]);
    const ui = "./ui" in exports ? yield* entryOf(dir, "./ui", exports["./ui"]) : undefined;
    return { dir, main, ui } satisfies UserPlugin;
  });

// What the folder holds, or undefined when it is no plugin.
const readFolder = (path: string, folder: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const unnamed = (reason: string): UserFolder => ({
      folder,
      package: folder,
      description: undefined,
      plugin: Result.fail(reason),
    });
    return yield* Effect.gen(function* () {
      const info = yield* fs
        .stat(path)
        .pipe(
          Effect.mapError((error) =>
            isNotFound(error) ? "it is a link to a folder that does not exist" : error.message,
          ),
        );
      if (info.type !== "Directory") return undefined;
      const text = yield* fs.readFileString(`${path}/package.json`).pipe(
        Effect.catchIf(isNotFound, () => Effect.undefined),
        Effect.mapError((error) => `package.json: ${error.message}`),
      );
      if (text === undefined) return undefined;
      const json = parsedJson(text);
      if (Result.isFailure(json)) return unnamed(`package.json: ${json.failure}`);
      const named = SchemaParser.decodeUnknownResult(Named)(json.success);
      if (Result.isFailure(named)) return unnamed(`package.json: ${messageOf(named.failure)}`);
      const { name, description } = named.success;
      if (!isPackageName(name))
        return unnamed(`package.json: "${name}" is not a valid npm package name`);
      const dir = yield* fs.realPath(path).pipe(Effect.mapError((error) => error.message));
      const plugin = yield* Effect.result(pluginIn(dir, json.success));
      return {
        folder,
        package: name,
        description: describedAs(description),
        plugin,
      } satisfies UserFolder;
    }).pipe(Effect.catch((reason) => Effect.succeed(unnamed(reason))));
  });

// The plugins in the home's user/plugins/, or undefined when it has none of that folder.
export const userFolders = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const names = yield* Effect.result(fs.readDirectory(`${home}/${userPluginsDir}`));
    if (Result.isFailure(names)) {
      if (isNotFound(names.failure)) return undefined;
      const row: UserFolder = {
        folder: userPluginsDir,
        package: userPluginsDir,
        description: undefined,
        plugin: Result.fail(names.failure.message),
      };
      return [row];
    }
    const folders = yield* Effect.forEach(folderNames(names.success), (name) => {
      const folder = `${userPluginsDir}/${name}`;
      return readFolder(`${home}/${folder}`, folder);
    });
    return folders.filter((folder) => folder !== undefined);
  });
