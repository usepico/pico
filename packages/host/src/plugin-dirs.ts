import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import type { OnBootStep } from "./boot-step.ts";
import { definitionIn } from "./definition.ts";
import { type Found, idOf } from "./found-plugin.ts";
import { nameOf } from "./plugin-name.ts";
import { messageOf, textOf } from "./thrown.ts";

const named = (name: string, found: Found): Found => {
  const id = idOf(found);
  return id === undefined || nameOf(id) === name
    ? found
    : {
        _tag: "Misnamed",
        source: found.source,
        id,
        message: `its directory is ${name}, but its id ${id} names ${nameOf(id)}`,
      };
};

const required = ["package.json", "src/index.ts"];

const skipped = (name: string) => name === "node_modules" || name.startsWith(".");

const defaultImportDeadline = Duration.minutes(1);

interface Imports {
  readonly onBootStep: OnBootStep;
  readonly deadline: Duration.Duration | undefined;
}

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

const moduleAt = (file: string, deadline: Duration.Duration): Effect.Effect<unknown, string> =>
  file.includes("?")
    ? Effect.fail(
        "its src/index.ts failed to import: Bun cannot import a module whose path contains ?",
      )
    : Effect.tryPromise({
        try: (): Promise<unknown> => import(file),
        catch: (error) => `its src/index.ts failed to import: ${textOf(error, importFailure)}`,
      }).pipe(
        Effect.timeoutOrElse({
          duration: deadline,
          orElse: () =>
            Effect.fail(
              `its src/index.ts did not finish importing within ${Duration.format(deadline)}`,
            ),
        }),
      );

const loaded = (dir: string, deadline: Duration.Duration) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    for (const file of required)
      if (!(yield* fs.exists(path.join(dir, file)))) return yield* Effect.fail(`it has no ${file}`);
    const module = yield* moduleAt(path.join(dir, "src", "index.ts"), deadline);
    const exported = Predicate.hasProperty(module, "default") ? module.default : undefined;
    return yield* Effect.match(definitionIn(exported), {
      onSuccess: (definition): Found => ({
        _tag: "Loaded",
        source: { _tag: "Directory", dir },
        definition,
      }),
      onFailure: (unusable): Found => ({
        _tag: "Broken",
        source: { _tag: "Directory", dir },
        ...unusable,
      }),
    });
  });

const brokenAt = (dir: string, error: string | { readonly message: string }): Found => ({
  _tag: "Broken",
  source: { _tag: "Directory", dir },
  message: typeof error === "string" ? error : error.message,
});

const imported = (dir: string, name: string, imports: Imports) =>
  imports.onBootStep({ _tag: "ImportDirectory", dir }).pipe(
    Effect.andThen(loaded(dir, imports.deadline ?? defaultImportDeadline)),
    Effect.map((found) => named(name, found)),
    Effect.catch((error) => Effect.succeed(brokenAt(dir, error))),
  );

const entryAt = (dir: string, name: string, imports: Imports) =>
  FileSystem.FileSystem.use((fs) => fs.stat(dir)).pipe(
    Effect.map(({ type }) =>
      type === "Directory" ? Option.some(imported(dir, name, imports)) : Option.none(),
    ),
    Effect.catch((error) => Effect.succeedSome(Effect.succeed(brokenAt(dir, error)))),
  );

export const pluginsIn = (root: string, imports: Imports) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = (yield* fs.readDirectory(root)).filter((name) => !skipped(name)).toSorted();
    const entries = yield* Effect.forEach(names, (name) =>
      entryAt(path.join(root, name), name, imports),
    );
    return yield* Effect.all(Arr.getSomes(entries));
  });
