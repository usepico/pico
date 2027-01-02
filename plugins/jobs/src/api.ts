import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, ActionName, Plugin, PluginName } from "@usepico/kernel-api";
import { InputId } from "@usepico/loop/api";
import { Seq, SessionId } from "@usepico/transcript/api";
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
  started: Schema.Int.annotate({
    description: "When the job started, in milliseconds since the epoch",
  }),
  start: Seq.annotate({
    description:
      "Where the job started in the session: the seq of the session's newest entry when the plugin's work began, 0 when the session had none. A job began after a message when its start is at or after the message's seq.",
  }),
  ended: Schema.NullOr(Schema.Int),
});
export type Job = typeof Job.Type;

const Started = Schema.TaggedStruct("Started", {});
const Duplicate = Schema.TaggedStruct("Duplicate", { job: Job });
const NoSession = Schema.TaggedStruct("NoSession", {});
const Finished = Schema.TaggedStruct("Finished", {});
const AlreadyEnded = Schema.TaggedStruct("AlreadyEnded", { state: EndState });
const NotOwner = Schema.TaggedStruct("NotOwner", { owner: PluginName });
const NotFound = Schema.TaggedStruct("NotFound", {});

export const JobsApi = Plugin.api("pico/jobs", {
  actions: {
    start: Action.define({
      description:
        "Record a job: work your plugin runs in the background for a session, such as a long command. id is a ULID you choose; starting an id again records nothing and answers Duplicate with that job, so starting it again after a restart is safe. Answers NoSession, recording nothing, when the session does not exist or is being deleted; the work has no session to report to, so stop it. Fails when start is beyond the session's newest entry or when cancel is not an action of your plugin; an id already recorded answers Duplicate instead of failing.",
      input: Schema.Struct({
        id: JobId,
        session: SessionId,
        title: Schema.String,
        start: Seq.annotate({
          description:
            "The seq of the session's newest entry when the work began, 0 when the session had none. Read it first thing, before the work runs or anything waits, and keep it where a restart finds it; a recording that is retried or runs after a restart passes the same value. The job's report goes out with this start, so a rewind to a message the user sent after the work began keeps the report, and a value read later drops it. Fails when it is beyond the session's newest entry.",
        }),
        cancel: ActionName.annotate({
          description:
            "The action pico/jobs calls with { job }, the job's id, when the model cancels the job and when the job's session is archived. It stops the work and finishes the job as cancelled; a job whose work ended before the cancel reached it keeps the state it ended in.",
        }),
      }),
      output: Schema.Union([Started, Duplicate, NoSession]),
    }),
    finish: Action.define({
      description:
        "End a job your plugin started, with its state and a report for the model: what the work did, its result, and where its output is. The model reads the report once, as a notice. Only the plugin that started a job ends it, also after a restart of pico. Answers AlreadyEnded with the job's state when it already ended, as when pico/jobs ended it as cancelled after its cancel action failed, which is the only way pico/jobs ends a job itself, NotOwner when another plugin started it, and NotFound when no job has this id, as after its session was deleted; the job is gone, so stop trying.",
      input: Schema.Struct({ id: JobId, state: EndState, report: Schema.String }),
      output: Schema.Union([Finished, AlreadyEnded, NotOwner, NotFound]),
    }),
    list: Action.define({
      description: `List this session's jobs: work that plugins run in the background, such as a long command. Shows every running job, then the ${endedShown} that ended last. A job's report arrives as a notice when it ends.`,
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Struct({
        jobs: Schema.Array(Job),
        older: Schema.Int,
        text: Schema.String,
      }),
    }),
    pending: Action.define({
      description:
        "Stream the jobs of a session that still run or whose report has not reached the session yet, oldest first. The first item is the current list; after a job starts, ends or has its report delivered, the next item is the whole new list. Two changes close together may come as one item, a reader that falls behind gets the newest list, not each list in between, and no item equals the one before it.",
      stream: true,
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Array(Job),
    }),
    wait: Action.define({
      description: [
        "Wait for new input to this session: a job's report, a message from the user, or another notice.",
        "Returns at once when such input came in since your last reply, else when one comes in or timeout passes.",
        "The result only says whether input came in; the input itself follows the result.",
        "Fails when no job of this session is running and no input is waiting.",
      ].join(" "),
      input: Schema.Struct({
        timeout: Schema.optionalKey(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxWait })).annotate({
            description: `Seconds to wait; defaults to ${maxWait}`,
          }),
        ),
        session: SessionId,
      }),
      output: Schema.Struct({
        woke: Schema.Literals(["input", "timeout"]),
        text: Schema.String,
      }),
    }),
    cancel: Action.define({
      description:
        "Cancel a running job of this session. The job's report arrives as a notice when it ends. Fails for a job that already ended.",
      timeout: Duration.seconds(30),
      input: Schema.Struct({
        job: Schema.String.annotate({ description: "The job's id, as jobs shows it" }),
        session: SessionId,
      }),
      output: Schema.Struct({ job: Job, text: Schema.String }),
    }),
  },
});
