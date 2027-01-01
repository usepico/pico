import * as Duration from "effect/Duration";
import type { Job } from "./api.ts";

const span = (millis: number) => {
  const seconds = Math.max(0, Math.round(millis / 1000));
  return seconds === 0 ? "0s" : Duration.format(Duration.seconds(seconds));
};

const work = (job: Job) => `${job.owner} "${job.title}"`;

const firstLine = (title: string) => {
  const [first = "", ...rest] = title.trimStart().split("\n");
  return rest.some((line) => line.trim() !== "") ? `${first.trimEnd()}…` : first.trimEnd();
};

export const noticeText = (job: Job, report: string) =>
  `"${firstLine(job.title)}" ${job.state} (${job.owner}, job ${job.id})\n${report}`;

const jobLine = (job: Job, now: number) =>
  [
    job.id,
    job.state,
    work(job),
    job.ended === null
      ? `running for ${span(now - job.started)}`
      : `ran ${span(job.ended - job.started)}`,
  ].join("  ");

export const listText = (jobs: ReadonlyArray<Job>, older: number, now: number) =>
  jobs.length === 0
    ? "This session has no jobs."
    : [
        ...jobs.map((job) => jobLine(job, now)),
        ...(older === 0
          ? []
          : [`${older} older ended ${older === 1 ? "job is" : "jobs are"} not shown.`]),
      ].join("\n");

export const forcedReport = (job: Job, message: string) =>
  `pico/jobs ended this job as cancelled because its cancel action ${job.cancel} failed, so the work may still be running: ${message}`;

export const waitText = {
  arrived: "New input came in; it follows this result.",
  timedOut: (timeout: number) => `No new input came in within ${timeout} seconds.`,
  nothing: "Nothing to wait for: no job of this session is running.",
  noSession: (session: string) => `No session has the id ${session}.`,
};

export const cancelText = {
  ended: (job: Job) => `Job ${job.id} ended ${job.state}; its report follows this result.`,
  asked: (job: Job) =>
    `Asked ${job.owner} to stop job ${job.id}; its report arrives as a notice when the job ends.`,
  unknown: (id: string) => `No job of this session has the id ${id}.`,
  over: (job: Job) => `Job ${job.id} already ended ${job.state}; there is nothing to cancel.`,
};

export const startText = {
  beyond: (start: number, newest: number) =>
    `start ${start} is beyond the session's newest entry ${newest}; pass the seq of the session's newest entry when the work began`,
  notOwnCancel: (owner: string, cancel: string) =>
    `cancel must name an action of ${owner}, the plugin that starts the job, such as ${owner}/stop; ${cancel} is not one`,
};
