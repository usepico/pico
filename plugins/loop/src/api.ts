import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { ImageRef } from "@usepico/images/api";
import { Action, Hook, Plugin, PluginName } from "@usepico/kernel-api";
import { Message, ModelRef, Reply, Tool, ToolCallId, ToolName } from "@usepico/models/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { readInputs, readRequests, readRuns, readTools } from "@usepico/stats/api";
import { Answer, LoopEntry, ReplyEmbed, SessionModel } from "./entry.ts";
import { InputId } from "./input-id.ts";

export {
  Archive,
  ForeignEntry,
  Input,
  isForeign,
  LoopEntry,
  ModelResult,
  type OwnEntry,
  ReplyEmbed,
  Resume,
  RunEnd,
  RunStart,
  SessionModel,
  ToolResult,
} from "./entry.ts";
export { bounded, boundedLine } from "./bounded.ts";
export { InputId } from "./input-id.ts";
export { noTurn, type Turn, turnAfter } from "./turn.ts";

const Created = Schema.TaggedStruct("Created", {});
const Exists = Schema.TaggedStruct("Exists", {});
const Sent = Schema.TaggedStruct("Sent", { seq: Seq });
const Duplicate = Schema.TaggedStruct("Duplicate", { seq: Seq });
const NoSession = Schema.TaggedStruct("NoSession", {});
const Arrived = Schema.TaggedStruct("Arrived", { seq: Seq });
const TimedOut = Schema.TaggedStruct("TimedOut", {});
const Interrupted = Schema.TaggedStruct("Interrupted", { seq: Seq });
const WaitingForUser = Schema.TaggedStruct("WaitingForUser", {});
const Idle = Schema.TaggedStruct("Idle", {});
const Deleted = Schema.TaggedStruct("Deleted", {});
const NotFound = Schema.TaggedStruct("NotFound", {});
const Held = Schema.TaggedStruct("Held", { seq: Seq });
const Archived = Schema.TaggedStruct("Archived", { seq: Seq });
const Set = Schema.TaggedStruct("Set", { seq: Seq });
const Unchanged = Schema.TaggedStruct("Unchanged", {});
const NotArchived = Schema.TaggedStruct("NotArchived", {});
const SessionState = Schema.Struct({
  session: SessionId,
  archived: Schema.Boolean,
  running: Schema.Boolean,
  paused: Schema.Boolean,
  needsUser: Schema.Boolean,
  wait: Schema.optionalKey(
    Schema.Struct({ since: Schema.Int, about: Schema.NullOr(Schema.String) }),
  ),
  end: Schema.NullOr(
    Schema.Struct({
      seq: Seq,
      tag: Schema.Literals(["Done", "WaitingForUser", "Interrupted", "Failed"]),
    }),
  ),
  lastMessage: Schema.NullOr(Schema.Int),
});
const Rendered = Schema.Struct({
  model: ModelRef,
  system: Schema.Array(Schema.String),
  tools: Schema.Array(Tool),
  messages: Schema.Array(Message),
  tail: Schema.Array(Schema.String),
  cacheKey: SessionId,
  through: Seq,
});

const ToolCallValue = Schema.Struct({
  session: SessionId,
  cwd: Schema.String,
  plugins: Schema.Array(PluginName),
  call: Schema.Struct({ id: ToolCallId, name: ToolName, input: Schema.Json }),
  result: Schema.NullOr(Answer),
});

export const LoopApi = Plugin.api("pico/loop", {
  actions: {
    create: Action.define({
      description:
        "Create a session with an id you choose, its working directory, and the model its runs call, which pico/loop/set-model can change. A model pico/models/check refuses fails the call with check's message and creates nothing. Answers Exists when a session has this id already; that session keeps its model. Answers Deleted, writing nothing, when a session with this id was deleted: a deleted session's id is never a session again.",
      input: Schema.Struct({ id: SessionId, cwd: Schema.String, model: ModelRef }),
      output: Schema.Union([Created, Exists, Deleted]),
    }),
    send: Action.define({
      description:
        "Send a session a message to act on; for information it only needs to know of, such as a job report, use notify. id is a ULID you choose: sending an id again writes nothing and answers Duplicate with the first input's seq. images are references pico/images/add answered for this session, which the model sees after the text; a reference of another session fails the call and writes nothing. The input starts a run, or the open run reads it in its next model request, or a new run starts for it when the open run ends first, unless it ended Interrupted; it unarchives an archived session. Answers Sent once the input is written, without waiting for the run, and NoSession when the session does not exist or a delete of it has started, also one that failed.",
      timeout: Duration.minutes(2),
      input: Schema.Struct({
        session: SessionId,
        id: InputId,
        text: Schema.String,
        images: Schema.optionalKey(Schema.Array(ImageRef)),
      }),
      output: Schema.Union([Sent, Duplicate, NoSession]),
    }),
    notify: Action.define({
      description:
        "Send a session information from your plugin that it only needs to know of, such as a job report; for a message to act on, use send. The model reads the text after a first line [from <your plugin's name>]. notify and send share ids: sending an id either one wrote answers Duplicate with the first input's seq. The notice does not interrupt an open run, which reads it after the current reply's tool results; otherwise it starts a run, except while the session is archived or its last run ended Interrupted with none since: then it answers Held, starts no run, and the next run reads it. Answers Sent once the input is written, without waiting for the run. Fails, writing nothing, when start is beyond the session's newest entry.",
      input: Schema.Struct({
        session: SessionId,
        id: InputId,
        text: Schema.String,
        start: Seq.annotate({
          description:
            "The seq of the session's newest entry when the work this notice is about began, 0 when the session had none. Read it when the work starts: read just before notify, it lies after the messages the user sent while the work ran, and a rewind to one of them drops the notice. After a rewind the model reads the notice as long as the notice or its start is still in the conversation; when only the notice is, an added line says its start was taken back. For a notice with no work of its own, pass the session's newest seq, so that a rewind past it drops the notice, or the session's first seq, which no rewind takes back, so that the notice stays after every rewind.",
        }),
      }),
      output: Schema.Union([Sent, Held, Duplicate, NoSession]),
    }),
    model: Action.define({
      description:
        "Answer the model a session's runs call, as pico/loop/create or the newest pico/loop/set-model stored it.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([SessionModel, NoSession]),
    }),
    "set-model": Action.define({
      description:
        "Change the model a session's runs call. It takes effect at the next model request, also in an open run, and that request carries the conversation so far; a request already being prepared or sent keeps its model, and its reply stays. A run waiting to retry waits as long as before and counts its earlier attempts, then sends the retry to the new model. model replaces the old one whole: an effort left out is not kept. Starts no run and leaves an archived session archived. A model pico/models/check refuses fails the call with check's message and changes nothing. Answers Set with the seq of the entry that stores the model; Unchanged, writing nothing, when the session has this model with this effort already; and NoSession when the session does not exist, has no model, or a delete of it has started, also one that failed.",
      input: Schema.Struct({ session: SessionId, model: ModelRef }),
      output: Schema.Union([Set, Unchanged, NoSession]),
    }),
    render: Action.define({
      description:
        "Render the model request the session would send now, through the request hook, and answer it without sending it or writing an entry; the hook's handlers still do what they do for every request, such as reading files. tail is the request's current state: a caller whose request answers now includes it after messages, and a caller whose output is kept for later requests leaves it out. through is the cutoff: the hook gets the session's entries up to that seq, and while a tool call of the open run has no result yet, only those that call's request got. A request that keeps model, system, tools and cacheKey and appends to messages shares its start with this one up to the end of messages, not tail, so a provider's prompt cache can reuse that start.",
      timeout: Duration.seconds(30),
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Rendered, NoSession]),
    }),
    "plugins-on": Action.define({
      description:
        'Answer the plugins that are on for a session now: every plugin that is on in pico, less those the plugins hook takes out. For an action that runs a hook of its own on behalf of a session, as pico/tools/run and pico/files-tools/read do: pass the list to Hooks.run as plugins. A handler that finds plugins in its hook\'s value, as in the request, tool-call and session-tools hooks, passes that instead, since the list may change between two reads. Fails when a handler of the plugins hook fails; fail too then, since going on with "all" turns every plugin back on for the session.',
      timeout: Duration.seconds(15),
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Array(PluginName),
    }),
    "await-input": Action.define({
      description:
        "Wait for an input to the session, sent with send or notify. Answers Arrived with the seq of the oldest input that no model request with a reply has read, or that came in during the call, at once when one exists. Answers TimedOut when none comes in within timeout seconds. The answer carries no text; the model reads the input as a message of the session.",
      input: Schema.Struct({
        session: SessionId,
        timeout: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3600 })),
      }),
      output: Schema.Union([Arrived, TimedOut, NoSession]),
    }),
    interrupt: Action.define({
      description:
        "Stop the session's open run: end it as Interrupted and cancel its model request. A reply the reply hook still works on is written first, as the model wrote it, without embeds or text changes. Answers Idle, changing nothing, when no run is open. No input sent during the stopped run and no later notice starts a run; the next send does.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Interrupted, Idle]),
    }),
    "wait-for-user": Action.define({
      description:
        "Call from inside a tool's action when the next step is the user's, such as an answer to a question the tool just showed. Store what the tool needs to go on before you call it, call it last, then return the tool's result. The run does not end at once: it runs the other calls of the same reply, writes their results, including this tool's, and ends WaitingForUser without another model request. Called while no tool runs, such as during a model request, it takes effect once that reply's calls have their results. An interrupt after the call ends the run Interrupted, and a run that fails ends Failed. Any later input to the session goes on with the work, a notice too, so the session is waiting for the user until an input that is not a notice follows the wait-for-user entry this action writes. This is for the user only: never call it to wait for a job or another machine. When a tool returns before that work is done, the run ends as usual and the work's report comes in with pico/loop/notify. pico/jobs/wait is the model's tool that keeps a run open. Answers Idle, writing nothing, when no run is open or the session does not exist.",
      input: Schema.Struct({
        session: SessionId,
        about: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "One line that says what the user has to decide, such as the question the tool just showed. Kept with the wait and shown by pico/loop/states and pico/sessions/attention. Line breaks become one space and it is cut to 200 characters, never refused; blank counts as none.",
          }),
        ),
      }),
      output: Schema.Union([WaitingForUser, Idle]),
    }),
    archive: Action.define({
      description:
        "Set whether a session is archived. Archiving ends the open run as Interrupted; unarchiving starts no run. A change writes an archive entry and runs the archived hook. With unchangedSince, archive writes nothing when the session has an archive entry with a higher seq, so a plugin acting on an older change does not undo a newer one. Answers Unchanged, writing nothing, when the session already is in that state or changed after unchangedSince, and NoSession when the session does not exist or a delete of it has started, also one that failed.",
      timeout: Duration.minutes(2),
      input: Schema.Struct({
        session: SessionId,
        archived: Schema.Boolean,
        unchangedSince: Schema.optionalKey(Seq),
      }),
      output: Schema.Union([Archived, Unchanged, NoSession]),
    }),
    states: Action.define({
      description:
        "Stream the state of every session, children included, in no set order. The first item is the current list; after a run starts or ends, a session asks or is answered, a session is archived or unarchived, or a session is made or deleted, the next item is the whole new list, and a change that leaves every row as it was sends none. A reader that falls behind gets the newest list, not each list in between. Each row is derived from the session's entries as they are now, so nothing is stored: running is true from a run-start until its run-end; paused is true while the session has an open run that pico/loop holds back in this start until a message comes, as the resume-runs hook describes, a notice's run included, and it is false until the handlers of that hook have answered, so a start that resumes runs never shows it; a paused session is also running; end is the newest run-end's seq and tag, null before the first; lastMessage is the time in milliseconds since the epoch of the newest entry that counts as a message, null when none does: an input that is not a notice, or a run-end that is Done, WaitingForUser or Failed. A notice, a run-start, an Interrupted run-end and every other entry do not move it, so a list sorted by it does not reorder when a notice arrives or the user stops a run; archived is true from an archive entry that archives, also once a delete has begun; needsUser is true when a tool called pico/loop/wait-for-user, its run ended WaitingForUser, and no input that is not a notice has followed, so it stays true while a notice runs and after it, and it does not depend on a client having looked. wait is present exactly while needsUser is true: since is the time in milliseconds since the epoch of the run-end that left the session waiting, which a notice and its run leave as it was unless that run asks again and ends WaitingForUser, and about is the about of the newest wait-for-user since the last answer, also while a run that asked again is open, null when that call gave none. The rows read the transcript as it is, so entries a plugin hides from the model, as pico/rewind does, still count.",
      stream: true,
      output: Schema.Array(SessionState),
    }),
    inputs: readInputs,
    runs: readRuns,
    requests: readRequests,
    tools: readTools,
    delete: Action.define({
      description:
        "Delete an archived session with all its entries, after the deleted hook lets each plugin delete what it keeps for the session. The delete goes on when its caller stops waiting, and a second delete of the session waits for it and answers the same. When a plugin's cleanup fails, the call fails naming the plugin and keeps the session; delete again to retry every cleanup, or turn that plugin off to delete without it. Answers NotArchived, deleting nothing, when the session is not archived.",
      timeout: Duration.minutes(2),
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Deleted, NotArchived, NotFound]),
    }),
  },
  hooks: {
    plugins: Hook.define({
      description:
        "Runs before each model request and tool call of a run, and for each pico/loop/render and pico/loop/plugins-on, to decide which plugins are on for the session. plugins starts as every plugin that is on in pico; filter handlers take names out of it. A plugin taken out runs no handler of the request, reply, tool-call and resume-tool-call hooks, nor of a hook another plugin runs with the session's list, such as pico/tools/session-tools and pico/files-tools/readers. Its handlers of every other hook still run, archived and deleted included, and its actions still answer. A reply gets the list its request got. The list may change between requests: once a plugin that hides or shortens entries is taken out, the next request carries them again. A handler that cannot tell which plugins to take out fails: the run then ends Failed without sending the request or running the call, and render, plugins-on and every action that asks plugins-on fail. A handler must not call plugins-on or render, run or search of pico/tools, or pico/files-tools/read for the session, since each runs this hook again.",
      value: Schema.Struct({ session: SessionId, plugins: Schema.Array(PluginName) }),
      onFailure: "fail",
    }),
    request: Hook.define({
      description:
        "Runs before each model request of a run, and for each pico/loop/render, which may find no run open. The value is the session, its cwd, fixed for the run, plugins, and the request: model, system parts, tools, and entries, which start as the session's entries in seq order up to the newest the request reads, other plugins' kinds included. plugins holds the plugins that are on for the session in this request, as the plugins hook left them; no other plugin's handlers of this hook run. A handler that runs a hook of its own to shape the request passes plugins on to Hooks.run, and every handler returns plugins unchanged. Init handlers choose the entries the request starts from, as pico/rewind hides rewound ones. Extend handlers append system parts, tail parts, tools and entries. last is the seq of the session's newest entry when the loop built the request, also when entries stop before it. An entry a handler adds takes a seq above last, so it never shares a seq with an entry of the session, including one an init handler hid; a returned entry at or below last that does not match one of the entries the hook started with by seq, kind and key fails the request: the run ends Failed and pico/loop/render fails. Filter handlers may drop tools, and drop or change entries. A handler that picks entries by kind keeps the kinds it does not know. The loop sends the system parts and the tail parts sorted by priority, lowest first and ties in append order. tail is the current state: the loop computes it again for each request, it belongs to that request only, the loop never stores it, and it always comes after the messages. Put in it what changes from request to request, and keep it short, because it is uncached input on every request. A tail text is not an entry, so no handler of this hook sees it as one. The returned entries shape only this request's messages: the loop never writes them and decides the run's next step from the transcript alone.",
      value: Schema.Struct({
        session: SessionId,
        cwd: Schema.String,
        model: ModelRef,
        last: Seq,
        plugins: Schema.Array(PluginName),
        system: Schema.Array(Schema.Struct({ priority: Schema.Finite, text: Schema.String })),
        tools: Schema.Array(Tool),
        tail: Schema.Array(Schema.Struct({ priority: Schema.Finite, text: Schema.String })),
        entries: Schema.Array(LoopEntry),
      }),
      onFailure: "skip",
    }),
    reply: Hook.define({
      description:
        "Runs for each reply of the model, once it is complete and before the loop writes it or runs its tool calls; a model error does not run it. Only handlers of the plugins that were on for the session in the reply's request run. The value is the session, its cwd as the request hook gets it, the reply's content, and embeds, which starts empty. A handler may change the text of the reply's text parts. The loop stores the changed text with the reply, every client shows it, and the next model request carries it. When the content after the last handler differs from the model's in anything but the text of text parts, the loop keeps the content as the model wrote it, logs a warning that names the part and not the reply's text, and still keeps the embeds. So one handler that changes more than text costs the text changes of every handler for that reply. A handler that fails or runs past its time costs only its own changes. Change text in the init stage: embed handlers, such as those of pico/images and pico/html, run in extend and read the text as it stands then, and a later text change leaves embeds that were looked up for the older text. An embed is content that stands where the reply's text has `![alt](path)`: path is that destination as the markdown gives it, type is the UI plugin's embed type, such as acme/csv-ui/table for acme/csv-ui, which draws it, and data is the JSON that plugin reads. A handler appends embeds for the destinations its text shows, one for each distinct path. An extend handler leaves an embed already there unchanged, also another plugin's, and adds none for that path; a filter handler may change or drop it. The loop stores the embeds with the reply, so they show the content as it was when the reply was written, and sends them to no model. A destination without an embed, and one whose type no UI plugin draws, shows as a link. A web address (http or https) is a destination like a path: a handler may embed it. Nobody sees the reply until every handler has answered, so a handler limits its own time and leaves out an embed it could not finish. Interrupting or archiving the session interrupts the handler and writes the reply at once as the model wrote it, without embeds or text changes. When pico stops during the hook the reply is lost, and the resumed run asks the model again.",
      value: Schema.Struct({
        session: SessionId,
        cwd: Schema.String,
        content: Reply.fields.content,
        embeds: Schema.Array(ReplyEmbed),
      }),
      onFailure: "skip",
    }),
    "tool-call": Hook.define({
      description:
        "Runs for each tool call of a model reply, one at a time in the reply's order, before the next model request, except the one call a resumed run asks resume-tool-call about. The value is the session, its cwd as the request hook gets it, plugins, the call, and result, which starts as null. plugins holds the plugins that are on for the session in this call, as the plugins hook left them; no other plugin's handlers of this hook run. A handler that runs a hook of its own to shape the call passes plugins on to Hooks.run, and every handler returns plugins unchanged. The handler that runs the call sets result: text, what the model reads; failed; action, the action it called, also when the call failed; output, the action's JSON output on success without the fields text and images came from, left out when text is the whole output; and images, references pico/images/add answered, which the model sees after the text. An extend handler leaves a result already set unchanged; a filter handler may change it. Changing text changes neither output nor images, so a filter handler that must remove something, such as a secret, removes it from each. A call still without a result after the last handler fails, as no plugin ran it. Interrupting the run interrupts the handler.",
      value: ToolCallValue,
      onFailure: "skip",
    }),
    "resume-tool-call": Hook.define({
      description:
        "Runs instead of tool-call for the first tool call of an open run that has no result, when the run resumes after pico stopped. That call may have run already, or never started: the loop runs calls one at a time in order, so only this one can have started. The value is the same as tool-call's, and so are its rules for plugins, text, output, images and filters; a filter handler that removes something, such as a secret, listens to both hooks. A handler sets result when it can tell what became of the call, and leaves it null when it cannot. It runs the call again only when a second run is safe. The loop writes the result as a normal tool-result, runs the calls after it through tool-call, then asks the model. When no handler sets result, the loop writes a failed result saying that no result was recorded and the call may have taken effect. When the call has been without a result through five restarts in a row, with no reply or tool-result between, the loop writes that result without running this hook. Interrupting the run interrupts the handler. When pico stops during the hook, the next resume asks it again for the same call.",
      value: ToolCallValue,
      onFailure: "skip",
    }),
    "resume-runs": Hook.define({
      description:
        "Runs once each time pico starts, to decide whether runs go on without a person. resume starts true. A handler sets it false to keep every session as it is: an open run is not resumed, and a notice from pico/loop/notify is stored in the session but starts no run and does not go on with a paused run. Nothing is written for a paused run, so the next start that leaves resume true resumes it, with the notices stored meanwhile. A session goes on, for the rest of this start, once pico/loop/send has written a message in it: its open run resumes with that message, and later notices start runs in it. Each further message to that open run offers it again, and a run that is already going on is left alone. A send that fails or is interrupted while its write is under way may have stored the message, so it counts as written. A send answered Duplicate or NoSession, or one that fails before its write, does not. interrupt, archive, delete, set-model and render work as usual on a paused session, and pico/loop/states lists it as running and paused. A handler that fails or runs past its timeout leaves resume as it was. Sends and notices do not wait for the handlers and store their entries at once. No run starts until the handlers have answered, and then only those of sessions that a send reached, or all of them when resume is true.",
      value: Schema.Struct({ resume: Schema.Boolean }),
      onFailure: "skip",
    }),
    archived: Hook.define({
      description:
        "Runs after pico/loop/archive or a send changes whether a session is archived, and each time pico starts with archived true for every archived session, before a send, archive or delete of it goes ahead. Handlers return the value unchanged. On true a handler stops the work its plugin runs for the session; on false it restarts nothing. A handler must leave the same state when it runs twice for one change. Sends, archives and deletes of the session wait for the handlers, so a handler must not send to, archive or delete its own session or one that may be archiving it, such as its parent; use notify instead.",
      value: Schema.Struct({ session: SessionId, archived: Schema.Boolean }),
      onFailure: "skip",
    }),
    deleted: Hook.define({
      description:
        "Runs when pico/loop/delete deletes an archived session, before its entries are deleted, so handlers can still read them; no run of the session starts again. Handlers return the value unchanged. A handler deletes what its plugin keeps for the session and fails when it could not: the delete then stops and keeps the session, and the next delete runs every handler again. A handler must succeed when what it deletes is already gone.",
      value: Schema.Struct({ session: SessionId }),
      onFailure: "fail",
    }),
  },
});
