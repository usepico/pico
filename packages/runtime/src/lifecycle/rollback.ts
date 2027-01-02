import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { FailedStart, failedStartLines } from "@usepico/daemon/failed-starts";

const RolledBack = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
    rolledBackTo: Schema.String,
    at: Schema.String,
    failures: Schema.Array(FailedStart),
  }),
);

const rollbackFileName = "state/rolled-back.json";

export const rollbackFile = (home: string) =>
  Path.Path.useSync((path) => path.join(home, rollbackFileName));

// The text of the record pico-launcher left when it rolled a version back, or undefined when there is none.
// Two reads that return different text mean a rollback happened in between.
export const rollbackText = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readFileString(yield* rollbackFile(home));
  }).pipe(Effect.option);

const decode = Schema.decodeUnknownEffect(RolledBack);

export const rollbackMessage = (home: string, text: string, log: string) =>
  Effect.gen(function* () {
    const file = yield* rollbackFile(home);
    const record = yield* decode(text);
    return [
      `usepico: ${record.version} did not start and was rolled back to ${record.rolledBackTo}. Its starts, oldest first:`,
      ...record.failures.flatMap((failure, index) =>
        failedStartLines(
          failure,
          `${failure.restricted ? "Restricted" : "Normal"} start ${index + 1}`,
        ),
      ),
      `The record is ${file}. The output of pico-launcher is in ${log}.`,
    ].join("\n");
  }).pipe(
    Effect.orElseSucceed(
      () =>
        `usepico: a version was rolled back, but its record ${rollbackFileName} does not read as one`,
    ),
  );
