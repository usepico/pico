import type { Ending } from "./ending.ts";
import { defaultTimeout, liveLines, liveWidth, shownLimit } from "./limits.ts";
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
  timeout: `Seconds the command may run, also in the background, before it is killed; defaults to ${defaultTimeout}`,
  title:
    'A short phrase in plain words that says what the command does, for a person who does not see the command, such as "Run the slow test suite". It is shown in place of the command, also as the job\'s title.',
  session:
    "The session whose job the command becomes when it runs past 30 seconds; without one, the call waits until the command ends",
  call: "The id of the tool call that runs the command, which pico/tools fills in for the tool. A call of pico/tools/run has no tool call, so there call is absent. With a call, pico/shell/resume can find the command again after pico restarts.",
};

export const resumeText = {
  description: [
    "Answer what became of the command a call of run started, after pico stopped before the call's result was recorded, without running it again. It only reads, and takes the input run takes, with session and call required.",
    "Answers Running with the command's job when it became a job, running or ended: its report arrives as a notice, or did already, and the command's output is in the file log names, not in output. Answers Done, as run does, when the command ended without becoming a job; a command whose processes were killed from outside ends with Lost.",
    "When pico/shell is still deciding whether a command it found running at the start becomes a job, the call waits for that.",
    "Fails when the call started no command, and when no record tells whether the command started or ended: check before running it again.",
    "The call, session and command text together find the command; the newest one wins. The command text is the one run was given, which a handler of pico/kernel/action-call may have changed before the command was recorded: then no record has both, and the answer is the one that says no record tells.",
  ].join(" "),
  session:
    "The session of the call; pico/shell/resume looks for the command among this session's commands",
  timeout:
    "Has no effect on resume, which does not run the command; give the value the call to run had, if any",
  title:
    "Has no effect on resume, which finds the command without it; give the value the call to run had, if any",
  call: "The id of the tool call whose command to find",
  running: (job: string, log: string) =>
    `[now job ${job}, whose report arrives as a notice when the command ends; its output goes to ${log}]`,
  unstarted: "the command did not start",
  unrecorded:
    "no record tells whether this command started: the session has a record of this command without a call id, or of this call with another command. Check before running it again.",
  unsettled:
    "pico/shell could not tell in time whether this command started or how it ended. Check before running it again.",
};

export const stopText = {
  description:
    "Stop a command that runs as a job: kill its processes and end its job as cancelled. pico/jobs calls this when a job of pico/shell is cancelled.",
  unknown: (job: string) => `no running command of pico/shell has the job id ${job}`,
};

export const tailText = {
  description: `Stream the end of the output of a command that runs as a job, for a window that shows it live. Each item holds the last ${liveLines} lines, oldest first, as a terminal shows them: colour codes are removed, a carriage return overwrites its line, trailing blank lines are left out, and a line is cut to ${liveWidth} characters. The first item comes at once and also holds command, the whole command text; later items hold only lines, one when the lines changed, at most one a second. The stream ends after a last item when the command ends, and at once without an item when no running command has the job id.`,
};

export const deletedText = {
  unstarted: "the command did not start: its session was deleted",
  stopped: "the command was stopped: its session was deleted",
};

export const cwdText = {
  unstarted: (cwd: string, message: string) => `could not start ${shellName} in ${cwd}: ${message}`,
};

const endLine = (ending: Ending) => {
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
