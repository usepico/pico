import type { FailedStart, Restricted } from "@usepico/page-build/page";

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

// Each normal start that failed, in the lines a person reads: empty when pico-launcher left no record.
export const failuresText = (failures: ReadonlyArray<FailedStart>) =>
  failures.flatMap((failure, index) => failedStartLines(failure, `Normal start ${index + 1}`));

// What a plugin that a restricted start turned off gives as its reason on the command line.
export const restrictedReason = ({ failures }: Pick<Restricted, "failures">) =>
  failures.length === 0
    ? `pico runs restricted, and pico-launcher left no record of why. ${wayOut}.`
    : [
        `pico runs restricted because ${counted(failures.length)}. ${wayOut}:`,
        ...failuresText(failures),
        "Everything the daemon printed is in logs/launcher.log.",
      ].join("\n");
