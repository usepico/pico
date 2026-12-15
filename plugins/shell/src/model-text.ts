import type { Ending } from "./ending.ts";
import { defaultTimeout, maxTimeout, shownLimit } from "./limits.ts";
import { shellName } from "./platform.ts";
import type { Tail } from "./commands.ts";

export const runText = {
  description: [
    `Run a command in a new ${shellName} process and return its output, stdout and stderr together, and how it ended.`,
    "Each call starts fresh in the session's working directory: `cd` and variables do not carry over. stdin is empty.",
    "A command still running after 30 seconds moves to the background as a job and the call returns; the job's report arrives as a notice when the command ends.",
    "Processes the command leaves behind, such as ones started with `&`, are killed when it ends.",
    `The result shows the last ${shownLimit} characters of output; when there is more, it names the file that holds all of it.`,
  ].join(" "),
  command: "The command to run",
  timeout: `Seconds the command may run, also in the background, from 1 to ${maxTimeout}; defaults to ${defaultTimeout}. Then it is killed.`,
  cwd: "The absolute path of the directory the command runs in",
  session:
    "The session whose job the command becomes when it runs past 30 seconds; without one, the call waits until the command ends",
};

export const stopText = {
  description:
    "Stop a command that runs as a job: kill its processes and end its job as cancelled. pico/jobs calls this when a job of pico/shell is cancelled.",
  unknown: (job: string) => `no running command of pico/shell has the job id ${job}`,
};

export const cwdText = {
  unstarted: (cwd: string, message: string) => `could not start ${shellName} in ${cwd}: ${message}`,
};

export const endLine = (ending: Ending) => {
  switch (ending._tag) {
    case "Exited":
      return `[exit code ${ending.code}]`;
    case "TimedOut":
      return `[timed out after ${ending.seconds}s and killed]`;
    case "Killed":
      return ending.reason === "killed" ? "[killed]" : `[killed: ${ending.reason}]`;
    case "Lost":
      return "[ended without recording how: its processes were killed from outside]";
  }
};

const shown = (tail: Tail, log: string) =>
  tail.cut
    ? `[output cut to its last ${shownLimit} characters; all of it is in ${log}]\n${tail.text}`
    : tail.text;

const joined = (...parts: ReadonlyArray<string>) =>
  parts
    .filter((part) => part !== "")
    .map((part) => (part.endsWith("\n") ? part.slice(0, -1) : part))
    .join("\n");

export const doneText = (tail: Tail, log: string, ending: Ending) =>
  joined(shown(tail, log), endLine(ending));

export const runningText = (tail: Tail, log: string, job: string) =>
  joined(
    shown(tail, log),
    `[still running after 30s: now job ${job}, whose report arrives as a notice when it ends; its output goes to ${log}]`,
  );

export const reportText = (tail: Tail, log: string, ending: Ending) =>
  joined(shown(tail, log), endLine(ending), ...(tail.cut ? [] : [`[output: ${log}]`]));
