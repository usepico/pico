import * as Toml from "effect/encoding/Toml";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { BadConfig } from "./bad-config.ts";

export type Table = Readonly<Record<string, unknown>>;

export interface PicoToml {
  readonly plugins: ReadonlyMap<string, Table>;
  readonly unknownKeys: ReadonlyArray<string>;
}

const isTable = (value: unknown): value is Table =>
  Predicate.isObject(value) && !Predicate.isDate(value);

const shown = (value: unknown): string =>
  Array.isArray(value) ? "an array" : Predicate.isDate(value) ? "a date" : JSON.stringify(value);

export const parsedToml = (file: string, text: string): Result.Result<PicoToml, BadConfig> => {
  const bad = (message: string) => Result.fail(new BadConfig({ file, message }));
  const parsed = Toml.parse(text);
  if (Result.isFailure(parsed)) return bad(parsed.failure.message);
  const { plugins = {}, ...rest } = parsed.success;
  if (!isTable(plugins))
    return bad(
      `plugins must be a table of one table per plugin package, such as [plugins."@pico/plugin-models"], but it is ${shown(plugins)}`,
    );
  const tables = new Map<string, Table>();
  for (const [name, table] of Object.entries(plugins)) {
    if (!isTable(table))
      return bad(`[plugins."${name}"] must be a table, but it is ${shown(table)}`);
    tables.set(name, table);
  }
  return Result.succeed({ plugins: tables, unknownKeys: Object.keys(rest) });
};

export const readPicoToml = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(""),
      ),
      Effect.mapError((error) => new BadConfig({ file, message: error.message })),
    );
    return yield* Effect.fromResult(parsedToml(file, text));
  });
