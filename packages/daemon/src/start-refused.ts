import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { StartProblem } from "@usepico/kernel-api";
import * as Host from "@usepico/host";
import { ExitCode, reason, refusal } from "./exit-code.ts";

const Refusal = Schema.Struct({ problems: Schema.Array(StartProblem) });

const File = Schema.fromJsonString(Refusal);

const fileOf = (home: string) => `${home}/state/start-refused.json`;

// The restricted daemon is a new process. This file is how it learns what the refused daemon found.
// A state directory that cannot take a new file still lets the file be overwritten in place. A write
// that fails halfway leaves a file that does not parse, and the general reason applies.
export const writeRefusal = (home: string, problems: ReadonlyArray<StartProblem>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = fileOf(home);
    yield* fs.makeDirectory(`${home}/state`, { recursive: true });
    const text = yield* Schema.encodeEffect(File)({ problems });
    const partial = `${file}.${process.pid}`;
    // The mode is given at creation, so no one can read the file before it is set, and set again after
    // the write, as the umask may have taken bits from it.
    yield* Effect.gen(function* () {
      yield* fs.writeFileString(partial, text, { mode: 0o600 });
      yield* fs.chmod(partial, 0o600);
      yield* fs.rename(partial, file);
    }).pipe(
      Effect.tapError(() => fs.remove(partial, { force: true }).pipe(Effect.ignore)),
      Effect.catch(() =>
        Effect.andThen(fs.writeFileString(file, text, { mode: 0o600 }), fs.chmod(file, 0o600)),
      ),
    );
  }).pipe(Effect.ignore({ log: true }));

// pico-launcher kills a daemon that is not ready 90 seconds after it started, and starts it normally
// again. A refused start must end with exit 79 before that, also when a plugin's cleanup never returns.
const cleanupMillis = 10_000;

// Runs when the start-check hook is finished with problems, before the kernel cleans up the plugins.
export const refuseStart =
  (home: string, fs: FileSystem.FileSystem) => (problems: ReadonlyArray<StartProblem>) =>
    writeRefusal(home, problems).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.andThen(
        Effect.sync(() =>
          setTimeout(() => {
            Effect.runSync(Console.error(refusal({ problems })));
            process.exit(ExitCode.startRefused);
          }, cleanupMillis),
        ),
      ),
      Effect.asVoid,
    );

// A pico.toml this start cannot accept refuses the start like a plugin's problem does, so that the
// launcher's restricted start follows and pico is left to fix the file with.
export const refuseConfig = (home: string) => (error: Host.BadConfig) => {
  const problems = [{ plugins: [], message: reason(error) }];
  return Effect.andThen(
    writeRefusal(home, problems),
    Effect.fail(new Host.StartRefused({ problems })),
  );
};

const how =
  "Only the plugins needed to fix the problem are on, and pico.toml is not read. Fix the problem, then run `usepico restart` to try a normal start again.";

const bullet = (message: string) => `- ${message.replaceAll("\n", "\n  ")}`;

export const restrictedReason = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(fileOf(home));
    const { problems } = yield* Schema.decodeEffect(File)(text);
    return [
      "pico runs restricted because its normal start was refused:",
      ...problems.map(({ message }) => bullet(message)),
      how,
    ].join("\n");
  }).pipe(
    Effect.orElseSucceed(() =>
      [
        "pico runs restricted because its normal start was refused; the problems are in logs/launcher.log.",
        how,
      ].join("\n"),
    ),
  );
