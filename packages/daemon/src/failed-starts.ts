import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { FailedStart } from "@usepico/page-build/page";

export { FailedStart };
import { failedStartLines } from "./restricted.ts";

// state/failed-starts.json, which pico-launcher writes before it starts a restricted daemon.
export const FailedStarts = Schema.fromJsonString(
  Schema.Struct({ failures: Schema.Array(FailedStart) }),
);

export const failedStartsFile = (home: string) => `${home}/state/failed-starts.json`;

// The starts that led to this restricted one, or none when pico-launcher left no record that reads.
export const failedStartsOf = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(failedStartsFile(home));
    return (yield* Schema.decodeEffect(FailedStarts)(text)).failures;
  }).pipe(Effect.orElseSucceed((): ReadonlyArray<FailedStart> => []));

// state/rolled-back.json, which pico-launcher writes when it rolls a version back.
const RolledBack = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
    rolledBackTo: Schema.String,
    at: Schema.String,
    failures: Schema.Array(FailedStart),
  }),
);

const decodeRolledBack = Schema.decodeEffect(RolledBack);

// The version a rollback record is about, or none when the text does not read as a record.
export const rolledBackVersion = (text: string) =>
  decodeRolledBack(text).pipe(
    Effect.map(({ version }) => version),
    Effect.option,
  );

export const rollbackMessage = (text: string, file: string, log: string) =>
  Effect.gen(function* () {
    const record = yield* decodeRolledBack(text);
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
      () => `usepico: a version was rolled back, but its record ${file} does not read as one`,
    ),
  );
