import * as CliOutput from "effect/cli/CliOutput";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import type { BadConfig } from "@pico/host/api";
import { CommandFailed } from "./exit-code.ts";
import { hostApi } from "./host-api.ts";

const caretPadding = (before: string) =>
  before
    .split("\t")
    .map((part) => " ".repeat(CliOutput.displayWidth(part)))
    .join("\t");

const refusal = (text: string, { file, problem, at }: BadConfig) => {
  if (at === undefined) return `the daemon was not restarted: ${file}: ${problem}`;
  const source = text.split(/\r?\n/u)[at.line - 1] ?? "";
  const line = String(at.line);
  return [
    `the daemon was not restarted: ${file}:${line}:${at.column}: ${problem}`,
    `  ${line} | ${source}`,
    // effect's Toml counts the column in UTF-16 code units.
    `  ${" ".repeat(line.length)} | ${caretPadding(source.slice(0, at.column - 1))}^`,
  ].join("\n");
};

export const parsedPicoToml = (home: string) =>
  Effect.gen(function* () {
    const { parsedToml, picoTomlText } = yield* hostApi;
    const file = (yield* Path.Path).join(home, "user", "pico.toml");
    const text = yield* picoTomlText(file).pipe(
      Effect.mapError(
        (error) =>
          new CommandFailed({
            message: `the daemon was not restarted: cannot read ${file}: ${error.message}`,
          }),
      ),
    );
    const parsed = parsedToml(file, text);
    if (Result.isFailure(parsed))
      return yield* new CommandFailed({ message: refusal(text, parsed.failure) });
  });
