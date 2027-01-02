import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { JobId } from "@usepico/jobs/api";
import { RunEnd } from "@usepico/loop/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { ModelRef } from "@usepico/models/api";
import { cancelDescription, sendText, spawnedDescription, spawnText } from "./model-text.ts";

const sendTimeout = Duration.minutes(2);
const spawnTimeout = Duration.seconds(30);

const Title = Schema.String.check(
  Schema.makeFilter((title: string) => title.trim() !== "", { expected: "a title with text" }),
);
const Spawned = Schema.TaggedStruct("Spawned", { session: SessionId });
const CwdNotFound = Schema.TaggedStruct("CwdNotFound", { cwd: Schema.String });
const Exists = Schema.TaggedStruct("Exists", { session: SessionId });
const Deleted = Schema.TaggedStruct("Deleted", { session: SessionId });
const Sent = Schema.TaggedStruct("Sent", {});
const NotYourChild = Schema.TaggedStruct("NotYourChild", { child: Schema.String });
const SendDeleted = Schema.TaggedStruct("Deleted", { child: SessionId });
const Settled = Schema.TaggedStruct("Settled", {
  end: RunEnd,
  reply: Schema.NullOr(Schema.String),
});
const TimedOut = Schema.TaggedStruct("TimedOut", {});
const NoSession = Schema.TaggedStruct("NoSession", {});
const Archived = Schema.TaggedStruct("Archived", {});

export const Attention = Schema.Struct({
  running: Schema.Int,
  waiting: Schema.Array(
    Schema.Struct({ session: SessionId, since: Schema.Int, about: Schema.NullOr(Schema.String) }),
  ),
});

export const SessionsApi = Plugin.api("pico/sessions", {
  actions: {
    spawn: Action.define({
      description: spawnText.description,
      timeout: spawnTimeout,
      input: Schema.Struct({
        prompt: Schema.String,
        cwd: Schema.String,
        session: SessionId.annotate({ description: spawnText.session }),
        id: Schema.optionalKey(SessionId.annotate({ description: spawnText.id })),
        model: Schema.optionalKey(
          Schema.Struct(ModelRef.fields).annotate({ description: spawnText.model }),
        ),
        title: Schema.optionalKey(Title.annotate({ description: spawnText.title })),
      }),
      output: Schema.Union([Spawned, CwdNotFound, Exists, Deleted]),
    }),
    send: Action.define({
      description: sendText.description,
      timeout: sendTimeout,
      input: Schema.Struct({
        child: Schema.String.annotate({ description: sendText.child }),
        prompt: Schema.String,
        session: SessionId.annotate({ description: sendText.session }),
      }),
      output: Schema.Union([Sent, NotYourChild, SendDeleted]),
    }),
    cancel: Action.define({
      description: cancelDescription,
      input: Schema.Struct({ job: JobId }),
      output: Schema.Null,
    }),
    settled: Action.define({
      description:
        'Wait until a session has finished everything a message led to, and answer how it ended. Send the message with pico/loop/send first, then call settled with the seq that send answered. A run that ends with "tests are running" while its job runs is not the end: settled waits for the job, its report and the run that reads the report, and for the same in the session\'s child sessions. Answers Settled with the end of the last run and its reply, the last text the model wrote in that run after it read the message, null when there is none. A session whose last run was interrupted is settled at once, also while its jobs run, and also when that run had not read the message, since no run starts for it then. A session waiting for the user, that is, one whose run called pico/loop/wait-for-user and that got no input except a notice since, is settled at once the same way once the run that called it has ended, not while that run is open, also while its jobs or child sessions run, with end WaitingForUser and the reply of the run that waited, and also when a notice has started and ended another run since; a child session that waits for the user and has no job running or report to come does not keep its parent from settling, but a job of it that still runs does, until the report of that job has gone through. Answers Archived when the session was archived before it settled and no run was open to interrupt; TimedOut after timeout seconds, stopping nothing, so interrupt the session or cancel its jobs yourself; and NoSession when the session does not exist, is deleted during the call, or a delete of it has started, also one that failed. After a restart, repeat the same send and the same settled: they answer the same as long as the session got no other message.',
      input: Schema.Struct({
        session: SessionId,
        after: Seq.annotate({
          description: "The seq pico/loop/send answered, in Sent or in Duplicate",
        }),
        timeout: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 86_400 })).annotate({
          description: "Seconds to wait; a job such as a dev server may never end",
        }),
      }),
      output: Schema.Union([Settled, TimedOut, NoSession, Archived]),
    }),
    parent: Action.define({
      description:
        "Answer the session that started this session with spawn, or null when it is not a child session, was never one, or is deleted or being deleted. Answers null for a session that does not exist.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.NullOr(SessionId),
    }),
    child: Action.define({
      description:
        "Answer the child session whose runs the running job tracks, or null when no running job of pico/sessions has this id, as when the job just ended.",
      input: Schema.Struct({ job: JobId }),
      output: Schema.NullOr(SessionId),
    }),
    children: Action.define({
      description:
        "Stream the parent and child of every child session that still exists, ordered by child. The first item is the current list; after a spawn or a child's delete, the next item is the whole new list. A reader that falls behind gets the newest list, not each list in between, and no item equals the one before it.",
      stream: true,
      output: Schema.Array(Schema.Struct({ parent: SessionId, child: SessionId })),
    }),
    attention: Action.define({
      description:
        "Stream how many root sessions run and which wait for the user, for a client that shows it without reading every session; pico/loop/states has every session, children included, and sends all of them on each change. The first item is the current value; the next item follows each change, and a change that leaves the value as it was sends none, so no item equals the one before it. A reader that falls behind gets the newest item. running counts the sessions with an open run, one that waits for the user while a notice's run is open included, and not one that is paused, whose run waits for a message after a restricted start. waiting has a row for each session that waits for the user, oldest wait first and, for waits that began at the same time, ordered by session: since is the time in milliseconds since the epoch of the run-end that left it waiting, which a notice and its run do not change, and about is what the newest question since the last answer says, one line of at most 200 characters, null when the tool that asked gave none. Archived sessions and child sessions are in neither number.",
      stream: true,
      output: Attention,
    }),
  },
  hooks: {
    spawned: Hook.define({
      description: spawnedDescription,
      value: Schema.Struct({ parent: SessionId, child: SessionId }),
      onFailure: "fail",
    }),
  },
});
