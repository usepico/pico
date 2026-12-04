import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import type { PluginId } from "@pico/plugin-api";
import { type Definition, definitionIn } from "./definition.ts";
import { nameOf } from "./plugin-name.ts";
import { messageOf, textOf } from "./thrown.ts";

export type Found =
  | { readonly _tag: "Loaded"; readonly dir: string; readonly definition: Definition }
  | {
      readonly _tag: "Broken";
      readonly dir: string;
      readonly id?: PluginId;
      readonly message: string;
    }
  | {
      readonly _tag: "Misnamed";
      readonly dir: string;
      readonly id: PluginId;
      readonly message: string;
    };

export const idOf = (found: Found): PluginId | undefined =>
  found._tag === "Loaded" ? found.definition.api.id : found.id;

const named = (name: string, found: Found): Found => {
  const id = idOf(found);
  return id === undefined || nameOf(id) === name
    ? found
    : {
        _tag: "Misnamed",
        dir: found.dir,
        id,
        message: `its directory is ${name}, but its id ${id} names ${nameOf(id)}`,
      };
};

const required = ["package.json", "src/index.ts"];

const skipped = (name: string) => name === "node_modules" || name.startsWith(".");

const importDeadline = Duration.minutes(1);

const at = (error: unknown) =>
  Predicate.hasProperty(error, "position") &&
  Predicate.hasProperty(error.position, "file") &&
  Predicate.hasProperty(error.position, "line") &&
  Predicate.hasProperty(error.position, "column")
    ? ` at ${String(error.position.file)}:${String(error.position.line)}:${String(error.position.column)}`
    : "";

const described = (error: unknown) => `${messageOf(error)}${at(error)}`;

const importFailure = (error: unknown) =>
  error instanceof AggregateError
    ? [described(error), ...Arr.map(error.errors, described)].join("\n  ")
    : described(error);

const moduleAt = (file: string): Effect.Effect<unknown, string> =>
  file.includes("?")
    ? Effect.fail(
        "its src/index.ts failed to import: Bun cannot import a module whose path contains ?",
      )
    : Effect.tryPromise({
        try: (): Promise<unknown> => import(file),
        catch: (error) => `its src/index.ts failed to import: ${textOf(error, importFailure)}`,
      }).pipe(
        Effect.timeoutOrElse({
          duration: importDeadline,
          orElse: () =>
            Effect.fail(
              `its src/index.ts did not finish importing within ${Duration.format(importDeadline)}`,
            ),
        }),
      );

const loaded = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    for (const file of required)
      if (!(yield* fs.exists(path.join(dir, file)))) return yield* Effect.fail(`it has no ${file}`);
    const module = yield* moduleAt(path.join(dir, "src", "index.ts"));
    const exported = Predicate.hasProperty(module, "default") ? module.default : undefined;
    return yield* Effect.match(definitionIn(exported), {
      onSuccess: (definition): Found => ({ _tag: "Loaded", dir, definition }),
      onFailure: (unusable): Found => ({ _tag: "Broken", dir, ...unusable }),
    });
  });

const plugin = (dir: string, name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { type } = yield* fs.stat(dir);
    return type === "Directory" ? Option.some(named(name, yield* loaded(dir))) : Option.none();
  }).pipe(
    Effect.catch((error) =>
      Effect.succeedSome<Found>({
        _tag: "Broken",
        dir,
        message: typeof error === "string" ? error : error.message,
      }),
    ),
  );

export const pluginsIn = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = (yield* fs.readDirectory(root)).filter((name) => !skipped(name)).toSorted();
    return Arr.getSomes(
      yield* Effect.forEach(names, (name) => plugin(path.join(root, name), name)),
    );
  });
