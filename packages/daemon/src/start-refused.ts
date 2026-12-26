import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { StartProblem } from "@usepico/kernel-api";

const Refusal = Schema.Struct({ problems: Schema.Array(StartProblem) });

const File = Schema.fromJsonString(Refusal);

const fileOf = (home: string) => `${home}/state/start-refused.json`;

// The restricted daemon is a new process. This file is how it learns what the refused daemon found.
// The old file goes first, so a refusal whose write fails never shows an older one's problems.
export const writeRefusal = (home: string, problems: ReadonlyArray<StartProblem>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = fileOf(home);
    yield* fs.remove(file, { force: true });
    yield* fs.makeDirectory(`${home}/state`, { recursive: true });
    const partial = `${file}.${process.pid}`;
    yield* fs.writeFileString(partial, yield* Schema.encodeEffect(File)({ problems }));
    yield* fs.rename(partial, file);
  }).pipe(Effect.ignore({ log: true }));

const how = "Fix the problem, then run `pico restart` to try a normal start again.";

const bullet = (message: string) => `- ${message.replaceAll("\n", "\n  ")}`;

export const withoutUserPlugins = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(fileOf(home));
    const { problems } = yield* Schema.decodeUnknownEffect(File)(text);
    return [
      "pico runs without user plugins because its start with them was refused:",
      ...problems.map(({ message }) => bullet(message)),
      how,
    ].join("\n");
  }).pipe(
    Effect.orElseSucceed(() =>
      [
        "pico runs without user plugins because its start with them was refused; the problems are in logs/launcher.log.",
        how,
      ].join("\n"),
    ),
  );
