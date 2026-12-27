import type { SessionId } from "@usepico/transcript/api";
import * as Effect from "effect/Effect";
import { questionOf } from "./marks.ts";
import type { Run } from "./periods.ts";

export const spawnText = {
  description: [
    "Start a child session that works on prompt and reports back to you.",
    "prompt is the child's whole brief: it starts with none of your context.",
    "cwd is the child's working directory, an absolute path to a directory that exists: pass your own to share files with it, or a directory you made for it.",
    "profile limits the tools the child sees; without it the child gets your profile.",
    "Returns at once with the child's id, so keep working or end your reply.",
    "Each time the child finishes, the final reply of each of its runs arrives here as a report from pico/jobs.",
  ].join(" "),
  session: "The parent session, which gets the child's reports",
  started: (child: SessionId) =>
    `Started session ${child}. Its report arrives as a notice when it finishes.`,
  cwdNotFound: (cwd: string) =>
    `${cwd} is not an absolute path to a directory that exists. Pass your own working directory, or make the directory first.`,
  profilesOff: (profile: string) =>
    `pico/profiles is off, so no profile can limit the child's tools and ${profile} was not given to it. Spawn without profile, or tell the user.`,
  profileNotFound: (profile: string, known: ReadonlyArray<string>) =>
    known.length === 0
      ? `No profile is named ${profile}, and no profiles are defined.`
      : `No profile is named ${profile}. Known profiles: ${known.join(", ")}.`,
  noParent: (session: SessionId) => `no session of pico/loop has the id ${session}`,
};

export const sendText = {
  description: [
    "Send prompt to a child session you started.",
    "A busy child reads it at its next model call; an idle child starts working on it.",
    "Its answer comes in its next report, so send what changes its work: a correction, a fact it is missing, or a new task, not a status question.",
    "Answers NotYourChild for a session you did not start or that was deleted, and Deleted when a delete of the child has started, also one that failed, or it was deleted while the message was on its way.",
  ].join(" "),
  child: "The child session's id, as session_spawn answered it",
  session: "The session that sends: the child's parent",
  sent: (child: SessionId) =>
    `Sent to session ${child}. Its report arrives as a notice when it finishes.`,
  notYourChild: (child: string) =>
    `You cannot send to session ${child}: you did not start it, or it was deleted. Send only to the sessions session_spawn started for you that were not deleted.`,
  deleted: (child: SessionId) =>
    `Session ${child} was deleted or is being deleted, so it cannot take messages. Start a new session with session_spawn if the work still needs one.`,
};

export const cancelDescription =
  "Stop the child session's work that job tracks: end the child's open run as Interrupted and the job as cancelled, with a report of its runs. A job whose runs already ended ends as its last run did, and the child's later work goes on. pico/jobs calls this when a job of pico/sessions is cancelled.";

export const spawnedDescription =
  "Runs when a session starts a child session, after the child exists and before it reads its first prompt, so a handler's effect shows in the child's first model request. Handlers return the value unchanged. The hook runs again for the same child when pico restarts before the child got its prompt, so a handler must leave the same state when it runs twice.";

export const groupDescription = "Start child sessions and send them messages.";

export const subAgentPart =
  '# Sub-agent\nA parent session started you to do one part of its work. Messages after a [from pico/sessions] line come from the parent; the first one is its brief. Other messages come from the person using pico. Where these instructions say "the user", read "the parent session". Every reply that ends your turn reaches the parent as part of your report, so write it as the report the brief asks for. To ask the parent something, end your reply with the question. When you start a job, wait for it to end before your final reply.';

const runLines = (n: number, { end, reply }: Run): ReadonlyArray<string> => {
  const last = reply === undefined ? [] : ["Its last reply:", reply];
  switch (end._tag) {
    case "Done":
      return reply === undefined
        ? [`Run ${n} ended without a reply.`]
        : [`Run ${n} final reply:`, reply];
    case "WaitingForUser":
      return [`Run ${n} asked the user and stopped.`, ...last];
    case "Interrupted":
      return [`Run ${n} was interrupted.`, ...last];
    case "Failed":
      return [`Run ${n} failed: ${end.error}`, ...last];
  }
};

export const fromParent = (prompt: string) => `[from pico/sessions]\n${prompt}`;

export const deletedReport = (child: SessionId) =>
  `Session ${child} was deleted, and its runs since its last report were deleted with it.`;

export const deletingReport = (child: SessionId) =>
  `Session ${child} was deleted or is being deleted, so it did not get your message.`;

export const archivedReport = (child: SessionId, by: "parent" | "child") =>
  by === "child"
    ? `Session ${child} was archived before your message reached it, so it did not get the message. Send the message again to unarchive the session and run it.`
    : `Your session was archived before your message reached session ${child}, so ${child} did not get the message and is archived too. Send the message again to unarchive ${child} and run it.`;

const reportText = (child: SessionId, runs: ReadonlyArray<Run>, waiting: boolean) =>
  [
    waiting
      ? `Session ${child} stopped after ${runs.length === 1 ? "1 run" : `${runs.length} runs`} since its last report and is waiting for the user. It has not finished. It goes on when the user answers in that session or when you send the answer with session_send, and it reports again then.`
      : `Session ${child} finished ${runs.length === 1 ? "1 run" : `${runs.length} runs`} since its last report.`,
    ...runs.flatMap((run, at) => runLines(at + 1, run)),
  ].join("\n");

export const reportOf = (child: SessionId, runs: ReadonlyArray<Run>) =>
  Effect.map(questionOf(child), (asked) => reportText(child, runs, asked !== undefined));
