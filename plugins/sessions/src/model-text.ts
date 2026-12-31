import type { SessionId } from "@usepico/transcript/api";
import type { Run } from "./periods.ts";

export const spawnText = {
  description: [
    "Start a child session of session: it works on prompt in the background, and each time it finishes, the final reply of its runs reaches session as a report from pico/jobs.",
    "The model's tool for this is pico/session-tools/spawn, which also gives the child a title and a profile.",
    "The child gets model, else the model of session. Its tools are limited by every profile session was under when spawn ran, and the plugins a profile of session turns off are off for it too. To give the child a profile of its own, choose id, call pico/profiles/assign for it, then call spawn with that id.",
    "Answers Spawned with the child's id once the prompt is delivered, without waiting for the child's work.",
    "Answers CwdNotFound when cwd is not an absolute path to a directory that exists, Exists when a session has the id, and Deleted when a session with the id was deleted; each of these creates and sends nothing.",
    "Fails when session does not exist, when a delete of session has started by the time spawn reads it for the last time just before delivering the prompt, when pico/models/check refuses the model with its message, and when a handler of the hook pico/sessions/spawned fails, naming its plugin. These failures create nothing, except that a delete of session after the hook ran may leave a child that spawn deletes before it fails, so the id is then a deleted one. A delete that starts after that read deletes the child like any other session.",
  ].join(" "),
  session: "The parent session, which gets the child's reports",
  id: "The child's id, a ULID you choose; without it spawn makes one. A profile assigned to this id before spawn adds its limits and lifts none of the parent's. Each child needs a new id that nothing else uses: a session another caller makes with it while spawn runs may get the limits of the parent's profiles and a model from spawn",
  model: "The model the child's runs call; without it, the parent's",
  title:
    "The child's title, which names its job in the parent's tray and notices; without it, the first line of prompt. When pico/titles is on, it stores the title once the child exists, and a title that cannot be stored never refuses the spawn; the job is then named by the child's id.",
  noParent: (session: SessionId) => `no session of pico/loop has the id ${session}`,
};

export const titleNotSet = (child: SessionId, reason: string) =>
  `pico/sessions started session ${child} but could not give it its title: ${reason}`;

export const sendText = {
  description: [
    "Send prompt to a child session that session started with spawn.",
    "A busy child reads it at its next model call; an idle child starts working on it.",
    "Answers Sent once the message is written, NotYourChild for a session that session did not start or that was deleted, and Deleted when a delete of the child has started, also one that failed, or it was deleted while the message was on its way.",
    "The model's tool for this is pico/session-tools/send.",
  ].join(" "),
  child: "The child session's id",
  session: "The session that sends: the child's parent",
};

export const cancelDescription =
  "Stop the child session's work that job tracks: end the child's open run as Interrupted and the job as cancelled, with a report of its runs. A job whose runs already ended ends as its last run did, and the child's later work goes on. pico/jobs calls this when a job of pico/sessions is cancelled.";

export const spawnedDescription =
  "Runs in spawn once every check that can refuse has passed, before the child session exists, so a child never runs without what its handlers set up for it, such as the limits of its parent's profile. child is the id the session will get; no session has it yet, and no handler reads or writes the session. Handlers return the value unchanged. A handler that fails or runs past its timeout refuses the spawn: no session is created and spawn fails naming the handler's plugin. A record a handler kept for the child may stay behind although no session ever gets that id, so a handler must leave the same state when it runs twice for one id. All handlers together must finish within the 30 seconds spawn waits; past that, spawn fails with a timeout that names no plugin, and creates nothing. The hook never runs again for a child that exists.";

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

export const reportText = (child: SessionId, runs: ReadonlyArray<Run>, waiting: boolean) =>
  [
    waiting
      ? `Session ${child} stopped after ${runs.length === 1 ? "1 run" : `${runs.length} runs`} since its last report and is waiting for the user. It has not finished. It goes on when the user answers in that session or when you send the answer with session_send, and it reports again then.`
      : `Session ${child} finished ${runs.length === 1 ? "1 run" : `${runs.length} runs`} since its last report.`,
    ...runs.flatMap((run, at) => runLines(at + 1, run)),
  ].join("\n");
