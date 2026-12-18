import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { Message, ModelRef, Tool, ToolCallId, ToolName } from "@usepico/models/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Answer, LoopEntry, SessionModel } from "./entry.ts";
import { InputId } from "./input-id.ts";

export {
  Archive,
  ForeignEntry,
  Input,
  isForeign,
  LoopEntry,
  ModelResult,
  Resume,
  RunEnd,
  RunStart,
  SessionModel,
  ToolResult,
} from "./entry.ts";
export { InputId } from "./input-id.ts";

const Created = Schema.TaggedStruct("Created", {});
const Exists = Schema.TaggedStruct("Exists", {});
const Sent = Schema.TaggedStruct("Sent", { seq: Seq });
const Duplicate = Schema.TaggedStruct("Duplicate", { seq: Seq });
const NoSession = Schema.TaggedStruct("NoSession", {});
const Arrived = Schema.TaggedStruct("Arrived", { seq: Seq });
const TimedOut = Schema.TaggedStruct("TimedOut", {});
const Interrupted = Schema.TaggedStruct("Interrupted", { seq: Seq });
const Idle = Schema.TaggedStruct("Idle", {});
const Deleted = Schema.TaggedStruct("Deleted", {});
const NotFound = Schema.TaggedStruct("NotFound", {});
const Held = Schema.TaggedStruct("Held", { seq: Seq });
const Archived = Schema.TaggedStruct("Archived", { seq: Seq });
const Unchanged = Schema.TaggedStruct("Unchanged", {});
const NotArchived = Schema.TaggedStruct("NotArchived", {});
const Rendered = Schema.Struct({
  model: ModelRef,
  system: Schema.Array(Schema.String),
  tools: Schema.Array(Tool),
  messages: Schema.Array(Message),
  cacheKey: SessionId,
  through: Seq,
});

export const LoopApi = Plugin.api("pico/loop", {
  actions: {
    create: Action.command({
      description:
        "Create a session with an id you chose, its working directory, and the model its runs call. model is provider, model and an optional effort, as pico/models/reply takes it; a model pico/models/check refuses fails the call with check's message and creates nothing. Answers Exists when a session with this id already exists; a session that has a model keeps it.",
      input: Schema.Struct({ id: SessionId, cwd: Schema.String, model: ModelRef }),
      output: Schema.Union([Created, Exists]),
    }),
    send: Action.command({
      description:
        "Send a session a message for it to act on, from a person or from another session; the model reads text as given. For information the session only needs to know of, such as a job report, use notify. id is a ULID you choose for this input: sending the same id again writes nothing and answers Duplicate with the seq of the first input, so a resend is safe. A send always starts or joins a run. When a run is open, its next model request includes the input, or a new run starts for it when the run ends. Otherwise the input starts a run, which sends the session's messages to its model and writes the reply to the session's transcript, also after an interrupt. When the session is archived, the input unarchives it in the same write, starts a run, and runs the archived hook with archived false. Answers Sent with the input's seq once the input is written, without waiting for the run. A send waits while pico/loop/archive changes the session. Answers NoSession when the session does not exist or a delete of it has started, also one that failed.",
      timeout: Duration.minutes(2),
      input: Schema.Struct({ session: SessionId, id: InputId, text: Schema.String }),
      output: Schema.Union([Sent, Duplicate, NoSession]),
    }),
    notify: Action.command({
      description:
        "Send a session a notice from your plugin with information, not instructions, such as a report that a job finished; for a message the session should act on, use send. The model reads the text after a first line [from <your plugin's name>]. Otherwise it works as send does, and shares send's ids: sending an id that send or notify already wrote writes nothing and answers Duplicate with the seq of the first input. When a run is open, the notice does not interrupt it: the run's next model request includes the notice after the current reply and the results of that reply's tool calls, or a new run starts for it when the run ends. When no run is open, the notice starts one, unless the session's last run ended Interrupted and no run started since, or the session is archived. Then the notice is only recorded: it starts no run and answers Held with the input's seq, and the session's next run reads it. Answers Sent with the input's seq once the input is written, without waiting for the run. Answers NoSession when the session does not exist.",
      input: Schema.Struct({ session: SessionId, id: InputId, text: Schema.String }),
      output: Schema.Union([Sent, Held, Duplicate, NoSession]),
    }),
    model: Action.query({
      description:
        "Answer the model a session's runs call: the model pico/loop/create stored for the session, as provider, model and an optional effort. Answers NoSession when pico/loop/create made no session with this id.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([SessionModel, NoSession]),
    }),
    render: Action.query({
      description:
        "Render the model request the session would send now, through the request hook as a run renders each of its requests, and answer it without sending it. Answers model, system as the texts of the system parts in priority order, tools, messages and cacheKey: the arguments a run passes to pico/models/reply. through is the seq of the newest session entry the render passed to the request hook. The render writes no entry to the session; the request hook's handlers do what they do for every request, such as reading files. While the open run's newest reply has a tool call without a result, as while a tool runs, the render passes the request hook only the entries that reply's request read, so the messages hold no call without its result, and they equal that request's messages when the handlers read the same state as then, such as the same files. To send a request that starts with the same prompt as this render, so a provider's prompt cache can reuse it, keep model, system, tools and cacheKey as answered and append messages after the answered ones. Answers NoSession when pico/loop/create made no session with this id or the session is deleted during the render.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Rendered, NoSession]),
    }),
    "await-input": Action.query({
      description:
        "Wait for an input to the session, one sent with send or notify. Answers Arrived with the seq of the oldest input that came in during this call or that its model has not read, at once when one exists, as when an input came in while the model wrote the reply that led to this call; unread means after the newest model request the session has a reply to, or any input when it has none. Answers TimedOut when none comes in within timeout, in whole seconds from 1 to 3600, and NoSession when the session does not exist or is deleted while waiting. The answer carries no text; the model reads the input as a message of the session.",
      input: Schema.Struct({
        session: SessionId,
        timeout: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3600 })),
      }),
      output: Schema.Union([Arrived, TimedOut, NoSession]),
    }),
    interrupt: Action.command({
      description:
        "Stop the session's open run: end it as Interrupted and cancel its model request. Answers Interrupted with the seq of the run's end, or Idle and changes nothing when no run is open. Neither an input sent during the stopped run nor a later notice starts a new run; the next send does, and until then notify holds notices.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Interrupted, Idle]),
    }),
    archive: Action.command({
      description:
        "Set whether a session is archived. archived: true ends the session's open run as Interrupted, as interrupt does, and writes an archive entry; while the session is archived, notify records notices and starts no run, and send unarchives it. archived: false writes an archive entry and starts no run; the next input does. A change then runs the archived hook, where plugins stop the work they run for the session, such as its background jobs and child sessions. unchangedSince is an optional seq: when the session has an archive entry with a higher seq, archive writes nothing, so a plugin that archives a session because of an older change does not undo a newer one. The archive entry records unchangedSince as since. Answers Archived with the seq of the archive entry; Unchanged, writing nothing, when the session already is in that state or changed after unchangedSince; and NoSession when the session does not exist or a delete of it has started, also one that failed.",
      timeout: Duration.minutes(2),
      input: Schema.Struct({
        session: SessionId,
        archived: Schema.Boolean,
        unchangedSince: Schema.optionalKey(Seq),
      }),
      output: Schema.Union([Archived, Unchanged, NoSession]),
    }),
    delete: Action.command({
      description:
        "Delete an archived session: run the deleted hook, where plugins delete what they keep for the session, then delete the session with all its entries. From the start of the delete, a send or an archive of the session answers NoSession, also when the delete fails; another delete of it waits for this one and answers as it does; the delete goes on when its caller stops waiting. When a plugin's cleanup fails, the call fails with a message naming the plugin and keeps the session; delete it again to retry every cleanup, or turn that plugin off in pico.toml to delete the session without its cleanup. Answers Deleted; NotArchived, deleting nothing, when the session is not archived, so archive it first; and NotFound when no session has this id.",
      timeout: Duration.minutes(2),
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Deleted, NotArchived, NotFound]),
    }),
  },
  hooks: {
    request: Hook.define({
      description:
        "Runs before each model request of a run, and each time pico/loop/render renders a session, with a run open or none; a handler must not assume a run is open. The value is the session, the session's working directory as cwd, and the request: model, system parts, tools and entries. entries start as every entry of the session in seq order, up to the newest the request reads, including entries of kinds other plugins wrote, which the loop turns into no message. The loop reads cwd from pico/transcript once when the run starts and passes that value to every hook of the run. The loop starts the request with the session's model, no system parts, no tools and the session's entries. Init handlers decide which entries the request starts from, as pico/rewind does when it hides rewound entries. Extend handlers append system parts, tools and entries. Filter handlers may drop tools, and drop or change entries. An init or filter handler that picks entries by kind keeps the entries of kinds it does not know, which other handlers may read. A system part is a text with a priority: after the last handler the loop sorts the parts by priority, lowest first and parts of equal priority in the order handlers appended them, and sends their texts with model, tools and the messages made from entries to pico/models/reply. The entries a handler returns change only the messages of this request: the loop never writes them, and it decides the run's next step from the transcript alone.",
      value: Schema.Struct({
        session: SessionId,
        cwd: Schema.String,
        model: ModelRef,
        system: Schema.Array(Schema.Struct({ priority: Schema.Finite, text: Schema.String })),
        tools: Schema.Array(Tool),
        entries: Schema.Array(LoopEntry),
      }),
      onFailure: "skip",
    }),
    "tool-call": Hook.define({
      description:
        "Runs for each tool call of a model reply, one call at a time in the reply's order, before the next model request. The value is the session, the session's working directory as cwd, the call, and result, which starts as null. cwd is the value the run's request hooks get. A handler that runs the call sets result: text, the exact text the model reads; failed, whether the call failed; action, the name of the action that ran, whenever the handler called one, even when the call failed; and output, the action's JSON output when the call succeeded, minus what text already holds. A handler leaves output out when text is the whole output, as for a string output, and leaves out of output a field that text was taken from; a failed result has no output. The loop writes result to the session as the call's tool-result entry and sends text to the model. A handler leaves a result already set unchanged. A call whose result is still null after the last handler is answered as failed, because no plugin ran it, with no action and no output. Interrupting the run interrupts the handler.",
      value: Schema.Struct({
        session: SessionId,
        cwd: Schema.String,
        call: Schema.Struct({ id: ToolCallId, name: ToolName, input: Schema.Json }),
        result: Schema.NullOr(Answer),
      }),
      onFailure: "skip",
    }),
    archived: Hook.define({
      description:
        "Runs when pico/loop/archive or a send changes whether a session is archived, after the archive entry is written. The value is the session and archived, its new state; handlers return it unchanged. On archived true a handler stops the work its plugin runs for the session; on false it restarts nothing. Each time pico starts, the loop runs the hook again with archived true for every archived session, before a send, archive or delete of that session goes ahead, so a change a restart cut short still reaches every handler; a handler must leave the same state when it runs twice for one change. Sends, archives and deletes of the session wait until the handlers return, so a handler must not call send, archive or delete on its own session or on a session that may be archiving it, such as its parent; to tell a session something, use notify.",
      value: Schema.Struct({ session: SessionId, archived: Schema.Boolean }),
      onFailure: "skip",
    }),
    deleted: Hook.define({
      description:
        "Runs when pico/loop/delete deletes an archived session, before the session's entries are deleted, so a handler can still read them. The value is the session; handlers return it unchanged. From the start of the delete the session takes no send, so no run of it starts again. A handler deletes what its plugin keeps for the session, and fails when it could not: the delete then stops, fails with the handler's plugin named, and keeps the session, so the next delete runs every handler again. A handler must succeed when what it deletes is already gone.",
      value: Schema.Struct({ session: SessionId }),
      onFailure: "fail",
    }),
  },
});
