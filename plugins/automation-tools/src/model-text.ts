import type * as Schema from "effect/Schema";
import type { AutomationApi, Execution } from "@usepico/automation/api";
import { shownLimit } from "./limits.ts";

type Automations = typeof AutomationApi.actions.automations.output.Type;
type Refused = Exclude<
  typeof AutomationApi.actions.start.output.Type,
  { readonly _tag: "Started" | "Duplicate" | "Expired" }
>;
export type End = Exclude<
  typeof AutomationApi.actions.wait.output.Type,
  { readonly _tag: "TimedOut" }
>;

export const descriptions = {
  list: "List the automations you can start: each one's name, what it does, the JSON Schema of its payload, and its cron expressions, which it runs by only when they are not marked off.",
  start:
    "Start an automation as a background job of this session. Answers at once with the id of the execution, which is also the job's id; the job's report, with the result or the error, arrives as a notice when the execution ends. Fails when the session does not exist or is being deleted, and interrupts the execution unless it already ended; steps it ran before are not undone. Each call runs the automation again, also with the same payload. Cancelling the job interrupts the execution. When a call is stopped or times out before it answers, an execution that had not started never begins, and one that still runs is interrupted; one that has ended by then keeps its end, and its report arrives. A call cut by a restart of pico is different, though it reads as interrupted: its execution goes on as a job of this session, so look at the session's jobs before you start it again.",
  payload: "Matches the automation's payload schema, as automation_list shows it",
  session: "The session whose job the execution becomes",
  get: `Read one execution as JSON: its label, status, payload, result, error, errorLine, steps and slots, with times in epoch milliseconds. The label is what people see instead of the id, or null; errorLine is error put on one line and cut at 200 characters, when the execution failed. A group of slots limits how many executions do one piece of work at a time; slots are those this execution waits for or holds now. While the state of one is waiting, the execution stands in line, from the time in since until another execution gives back a slot of the group; the wait is also a running step, named wait for slot <name>. Shows ${shownLimit} characters from offset on, and names the next offset when there is more. An execution that still runs can change between two calls, so its parts may not fit together.`,
  offset: "Characters to skip; defaults to 0",
  cancel:
    "Interrupt the execution of a job that pico/automation-tools/start made. pico/jobs calls this when the job is cancelled. Answers once the interrupt is saved; the job ends when the execution has ended.",
};

const splits = (text: string, at: number) => (text.codePointAt(at - 1) ?? 0) > 0xffff;

// Starts and ends at whole characters.
export const part = (text: string, offset: number) => {
  const start = splits(text, offset) ? offset - 1 : offset;
  const limit = Math.min(text.length, start + shownLimit);
  const end = splits(text, limit) ? limit - 1 : limit;
  return { shown: text.slice(start, end), start, end };
};

export const listText = (automations: Automations) =>
  automations.length === 0
    ? "No automation is registered."
    : automations
        .map(({ name, description, payload, crons, cronsOn }) =>
          [
            `${name}: ${description}`,
            `payload: ${JSON.stringify(payload)}`,
            ...(crons === null
              ? ["crons: not known now"]
              : crons.length === 0
                ? []
                : [
                    `crons: ${crons.join(", ")}${cronsOn ? "" : " (off, so it does not run by them)"}`,
                  ]),
          ].join("\n"),
        )
        .join("\n\n");

export const startedText = (automation: string, id: string) =>
  `Started ${automation}: execution ${id} runs as the job with the same id. Its report arrives as a notice when it ends.`;

export const refusedText = (automation: string, refused: Refused, known: Automations) => {
  switch (refused._tag) {
    case "InvalidPayload":
      return `the payload does not match the schema of ${automation}: ${refused.message}`;
    case "NoAutomation":
      return known.length === 0
        ? `no automation is named ${automation}; none is registered`
        : `no automation is named ${automation}; registered: ${known.map(({ name }) => name).join(", ")}`;
  }
};

const readable = (value: Schema.Json) =>
  typeof value === "string" ? value : JSON.stringify(value, null, 2);

const cutTo = (value: Schema.Json, id: string) => {
  const text = readable(value);
  const { shown, end } = part(text, 0);
  return end === text.length
    ? shown
    : `${shown}\n[showing the first ${end} of ${text.length} characters; automation_get with execution ${id} reads all of it from its start]`;
};

export const reportText = (id: string, end: End) => {
  if (end._tag === "NotFound")
    return `pico/automation has no record of execution ${id}. It deletes old ones, so whether this one ran and how it ended is not known. It was not started again.`;
  switch (end.status) {
    case "succeeded":
      return `result: ${cutTo(end.result, id)}`;
    case "failed":
      return `error: ${cutTo(end.error, id)}`;
    case "interrupted":
      return "The execution was interrupted.";
  }
};

export const executionText = (execution: Execution) => JSON.stringify(execution, null, 2);

export const shownPart = (from: number, end: number, total: number) =>
  `[showing characters ${from + 1}-${end} of ${total}${end < total ? `; continue with offset=${end}` : ""}]`;

export const failure = {
  noExecution: (id: string) => `no execution has the id ${id}`,
  pastEnd: (offset: number, total: number) =>
    `offset ${offset} is past the end of the execution's text (${total} characters)`,
  noSession: (session: string) =>
    `session ${session} does not exist or is being deleted, so the execution has no session to report to; it was interrupted unless it had already ended`,
  noJob: (id: string) => `no running job of pico/automation-tools has the id ${id}`,
};
