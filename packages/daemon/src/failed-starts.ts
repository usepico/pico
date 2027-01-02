import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

// One start that pico-launcher saw end by itself. It holds either the problems a refused daemon
// reported or the last lines the daemon printed, and it may hold private text from the daemon's output.
export const FailedStart = Schema.Struct({
  restricted: Schema.Boolean,
  at: Schema.String,
  ended: Schema.String,
  code: Schema.NullOr(Schema.Int),
  problems: Schema.optionalKey(Schema.Array(Schema.String)),
  lines: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type FailedStart = typeof FailedStart.Type;

// state/failed-starts.json, which pico-launcher writes before it starts a restricted daemon.
export const FailedStarts = Schema.fromJsonString(
  Schema.Struct({ failures: Schema.Array(FailedStart) }),
);

export const failedStartsFile = (home: string) => `${home}/state/failed-starts.json`;

const indented = (text: string) => text.replaceAll("\n", "\n    ");

// The start's own words first, then what it reported: its problems, else the last lines it printed.
export const failedStartLines = (failure: FailedStart, title: string) => [
  `- ${title} ${failure.ended}${(failure.problems ?? failure.lines ?? []).length === 0 ? "" : ":"}`,
  ...(failure.problems ?? []).map((problem) => `  - ${indented(problem)}`),
  ...(failure.problems === undefined ? (failure.lines ?? []).map((line) => `  | ${line}`) : []),
];

const wayOut =
  "Only the plugins needed to fix the problem are on, and pico.toml is not read. Fix the problem, then run `usepico restart` to try a normal start again";

const counted = (count: number) =>
  count === 1 ? "its normal start failed" : `its ${count} normal starts failed`;

export const restrictedReason = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(failedStartsFile(home));
    const { failures } = yield* Schema.decodeEffect(FailedStarts)(text);
    if (failures.length === 0) return yield* Effect.fail("empty");
    return [
      `pico runs restricted because ${counted(failures.length)}. ${wayOut}:`,
      ...failures.flatMap((failure, index) =>
        failedStartLines(failure, `Normal start ${index + 1}`),
      ),
      "Everything the daemon printed is in logs/launcher.log.",
    ].join("\n");
  }).pipe(
    Effect.orElseSucceed(
      () => `pico runs restricted, and pico-launcher left no record of why. ${wayOut}.`,
    ),
  );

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
