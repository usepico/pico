import * as Toml from "effect/encoding/Toml";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { BadConfig } from "./bad-config.ts";

export type Table = Readonly<Record<string, unknown>>;

export interface PicoToml {
  readonly plugins: ReadonlyMap<string, Table>;
  readonly unknownKeys: ReadonlyArray<string>;
}

export const isTable = (value: unknown): value is Table =>
  Predicate.isObject(value) && !Predicate.isDate(value);

export const picoTomlOf = (
  file: string,
  value: Record<string, unknown>,
): Result.Result<PicoToml, BadConfig> => {
  const bad = (message: string) => Result.fail(new BadConfig({ file, message }));
  const { plugins = {}, ...rest } = value;
  if (!isTable(plugins))
    return bad(
      `plugins: invalid type: ${Formatter.format(plugins)}, expected a table of one table per plugin package, such as [plugins."@usepico/models"]`,
    );
  const tables = new Map<string, Table>();
  for (const [name, table] of Object.entries(plugins)) {
    if (!isTable(table))
      return bad(`[plugins."${name}"]: invalid type: ${Formatter.format(table)}, expected a table`);
    tables.set(name, table);
  }
  return Result.succeed({ plugins: tables, unknownKeys: Object.keys(rest) });
};

const parsedToml = (file: string, text: string): Result.Result<PicoToml, BadConfig> => {
  const parsed = Toml.parse(text);
  return Result.isFailure(parsed)
    ? Result.fail(new BadConfig({ file, message: parsed.failure.message }))
    : picoTomlOf(file, parsed.success);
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
