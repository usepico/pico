import * as Toml from "effect/encoding/Toml";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import type * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export class BadConfig extends Schema.TaggedError<BadConfig, { readonly brand: unique symbol }>()(
  "BadConfig",
  {
    file: Schema.String,
    problem: Schema.String,
    at: Schema.optionalKey(Schema.Struct({ line: Schema.Int, column: Schema.Int })),
  },
) {
  override get message() {
    const at = this.at === undefined ? "" : ` at line ${this.at.line}, column ${this.at.column}`;
    return `${this.file}${at}: ${this.problem}`;
  }
}

export const isTable = (value: unknown): value is Readonly<Record<string, unknown>> =>
  Predicate.isObject(value) && !Predicate.isDate(value);

const position = /^(.*) at line (\d+), column (\d+)$/su;

const unparsed = (file: string, message: string): BadConfig => {
  const [, problem, line, column] = position.exec(message) ?? [];
  return problem === undefined
    ? new BadConfig({ file, problem: message })
    : new BadConfig({ file, problem, at: { line: Number(line), column: Number(column) } });
};

const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

export interface PicoToml {
  readonly document: Readonly<Record<string, unknown>>;
  readonly plugins: ReadonlyMap<string, unknown>;
  readonly unknownKeys: ReadonlyArray<string>;
}

export const parsedToml = (file: string, text: string): Result.Result<PicoToml, BadConfig> => {
  const parsed = Toml.parse(text);
  if (Result.isFailure(parsed)) return Result.fail(unparsed(file, parsed.failure.message));
  const { plugins = {} } = parsed.success;
  if (!isTable(plugins))
    return Result.fail(
      new BadConfig({
        file,
        problem: `plugins must be a table of one table per plugin, such as [plugins."pico/guard"], but it is ${Formatter.format(plugins)}`,
      }),
    );
  const unknownKeys = Object.keys(parsed.success).filter((key) => key !== "plugins");
  return Result.succeed({
    document: parsed.success,
    plugins: new Map(Object.entries(plugins)),
    unknownKeys,
  });
};

export const picoTomlText = (file: string) =>
  FileSystem.FileSystem.use((fs) => fs.readFileString(file)).pipe(
    Effect.catchIf(isNotFound, () => Effect.succeed("")),
  );

export const picoToml = (file: string) =>
  picoTomlText(file).pipe(
    Effect.mapError((error) => new BadConfig({ file, problem: error.message })),
    Effect.flatMap((text) => Effect.fromResult(parsedToml(file, text))),
  );
