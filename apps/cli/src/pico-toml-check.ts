import * as CliOutput from "effect/cli/CliOutput";
import * as Toml from "effect/encoding/Toml";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import { CommandFailed } from "./exit-code.ts";

const position = /^(.*) at line (\d+), column (\d+)$/su;

const caretPadding = (before: string) =>
  before
    .split("\t")
    .map((part) => " ".repeat(CliOutput.displayWidth(part)))
    .join("\t");

const unparsed = (file: string, text: string, message: string) => {
  const [, problem, line, column] = position.exec(message) ?? [];
  if (problem === undefined || line === undefined || column === undefined)
    return `the daemon was not restarted: ${file}: ${message}`;
  const source = text.split(/\r?\n/u)[Number(line) - 1] ?? "";
  return [
    `the daemon was not restarted: ${file}:${line}:${column}: ${problem}`,
    `  ${line} | ${source}`,
    // effect's Toml counts the column in UTF-16 code units.
    `  ${" ".repeat(line.length)} | ${caretPadding(source.slice(0, Number(column) - 1))}^`,
  ].join("\n");
};

export const parsedPicoToml = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = (yield* Path.Path).join(home, "user", "pico.toml");
    const text = yield* fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(""),
      ),
      Effect.mapError(
        (error) =>
          new CommandFailed({
            message: `the daemon was not restarted: cannot read ${file}: ${error.message}`,
          }),
      ),
    );
    const parsed = Toml.parse(text);
    if (Result.isFailure(parsed))
      return yield* new CommandFailed({ message: unparsed(file, text, parsed.failure.message) });
  });
