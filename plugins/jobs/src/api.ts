import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, ActionName, Plugin, PluginName } from "@pico/kernel-api";
import { InputId } from "@pico/plugin-loop/api";
import { SessionId } from "@pico/plugin-transcript/api";
import { endedShown, maxWait } from "./limits.ts";

export const JobId = InputId;
export type JobId = typeof JobId.Type;

export const EndState = Schema.Literals(["done", "failed", "cancelled"]);
export type EndState = typeof EndState.Type;

export const Job = Schema.Struct({
  id: JobId,
  session: SessionId,
  owner: PluginName,
  title: Schema.String,
  cancel: ActionName,
  state: Schema.Union([Schema.Literal("running"), EndState]),
  started: Schema.Int,
  ended: Schema.NullOr(Schema.Int),
});
export type Job = typeof Job.Type;

const Started = Schema.TaggedStruct("Started", {});
const Duplicate = Schema.TaggedStruct("Duplicate", { job: Job });
const Finished = Schema.TaggedStruct("Finished", {});
const AlreadyEnded = Schema.TaggedStruct("AlreadyEnded", { state: EndState });
const NotOwner = Schema.TaggedStruct("NotOwner", { owner: PluginName });

const ThisSession = (reads: string) =>
  SessionId.annotate({ description: `The session whose jobs this call ${reads}` });

export const JobsApi = Plugin.api("pico/jobs", {
  actions: {
    start: Action.command({
      description: [
        "Record a job: work your plugin runs in the background for a session, such as a long command.",
        "id is a ULID you choose; starting an id that already exists records nothing and answers Duplicate with that job, so starting a job again after a restart is safe.",
        "cancel names an action of your plugin that takes { job }, the job's id: pico/jobs calls it when the model cancels the job, and it stops the work and calls finish with cancelled.",
        "Your plugin owns the job: only it can finish it, and the job stays running across a restart until it does.",
        "Answers Started. Fails when cancel is not an action of your plugin.",
      ].join(" "),
      input: Schema.Struct({
        id: JobId,
        session: SessionId,
        title: Schema.String,
        cancel: ActionName,
      }),
      output: Schema.Union([Started, Duplicate]),
    }),
    finish: Action.command({
      description: [
        "End a job your plugin started, with its state and a report for the model: what the work did, its result, and where its output is.",
        "pico/jobs sends the report to the job's session with pico/loop/notify, with the job's id as the input id, so the model reads it as a notice once.",
        "Answers Finished; AlreadyEnded with the state the job ended in, as when pico/jobs ended it as cancelled after its cancel action failed; and NotOwner with the owner when another plugin started the job.",
        "Fails when no job has this id.",
      ].join(" "),
      input: Schema.Struct({ id: JobId, state: EndState, report: Schema.String }),
      output: Schema.Union([Finished, AlreadyEnded, NotOwner]),
    }),
    list: Action.query({
      description: `List this session's jobs: work that plugins run in the background, such as a long command. Shows every running job, then the ${endedShown} that ended last, each with its id, state, plugin, title and run time. A job's report arrives as a notice when it ends.`,
      input: Schema.Struct({ session: ThisSession("lists") }),
      output: Schema.Struct({
        jobs: Schema.Array(Job),
        older: Schema.Int,
        text: Schema.String,
      }),
    }),
    wait: Action.query({
      description: [
        "Wait for new input to this session: a job's report, a message from the user, or another notice.",
        "Returns at once when such input came in since your last reply, else when one comes in or timeout passes.",
        "The result only says whether input came in; the input itself follows the result.",
        "Fails when no job of this session is running and no input is waiting.",
      ].join(" "),
      input: Schema.Struct({
        timeout: Schema.optionalKey(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxWait })).annotate({
            description: `Seconds to wait, from 1 to ${maxWait}; defaults to ${maxWait}`,
          }),
        ),
        session: ThisSession("waits on"),
      }),
      output: Schema.Struct({
        woke: Schema.Literals(["input", "timeout"]),
        text: Schema.String,
      }),
    }),
    cancel: Action.command({
      description:
        "Cancel a running job of this session: pico/jobs asks the plugin that runs it to stop the work. The job's report arrives as a notice when it ends. Fails for a job that already ended.",
      timeout: Duration.seconds(30),
      input: Schema.Struct({
        job: JobId.annotate({ description: "The job's id, as jobs shows it" }),
        session: ThisSession("cancels in"),
      }),
      output: Schema.Struct({ job: Job, text: Schema.String }),
    }),
  },
});
