import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { BadConfig } from "./bad-config.ts";
import { parsedJson } from "./parsed-json.ts";

export type Installed = ReadonlyMap<string, string>;

const example = 'such as {"@acme/plugin-todo": "3f2a91c0d4e1"}';

export const parsedPluginsJson = (
  file: string,
  text: string,
): Result.Result<Installed, BadConfig> => {
  const bad = (message: string) => Result.fail(new BadConfig({ file, message }));
  const json = parsedJson(text);
  if (Result.isFailure(json)) return bad(json.failure);
  const value = json.success;
  if (!Predicate.isObject(value) || Array.isArray(value))
    return bad(
      `invalid type: ${Formatter.format(value)}, expected an object that maps each plugin package to the version directory in use, ${example}`,
    );
  const installed = new Map<string, string>();
  for (const [name, version] of Object.entries(value)) {
    if (!Predicate.isString(version))
      return bad(
        `"${name}": invalid type: ${Formatter.format(version)}, expected the name of a version directory, ${example}`,
      );
    installed.set(name, version);
  }
  return Result.succeed(installed);
};

export const readPluginsJson = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed("{}"),
      ),
      Effect.mapError((error) => new BadConfig({ file, message: error.message })),
    );
    return yield* Effect.fromResult(parsedPluginsJson(file, text));
  });
