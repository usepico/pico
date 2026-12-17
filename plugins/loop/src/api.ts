import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { ModelRef, Tool, ToolCallId, ToolName } from "@usepico/models/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Answer, LoopEntry, SessionModel } from "./entry.ts";
import { InputId } from "./input-id.ts";

export {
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
        "Send a message a person wrote to a session; for a notice from a plugin, such as a job report, use notify. id is a ULID you choose for this input: sending the same id again writes nothing and answers Duplicate with the seq of the first input, so a resend is safe. When the session has no open run, the input starts one, which sends the session's messages to its model and writes the reply to the session's transcript; when a run is open, its next model request includes the input, or a new run starts for it when the run ends. Answers Sent with the input's seq once the input is written, without waiting for the run. Answers NoSession when the session does not exist.",
      input: Schema.Struct({ session: SessionId, id: InputId, text: Schema.String }),
      output: Schema.Union([Sent, Duplicate, NoSession]),
    }),
    notify: Action.command({
      description:
        "Send a notice from your plugin to a session, such as a report that a job finished; for a message a person wrote, use send. The model reads the text after a first line [from <your plugin's name>]. Otherwise it works as send does, and shares send's ids: sending an id that send or notify already wrote writes nothing and answers Duplicate with the seq of the first input. When the session has no open run, the notice starts one. When a run is open, the notice does not interrupt it: the run's next model request includes the notice after the current reply and the results of that reply's tool calls, or a new run starts for it when the run ends. Answers Sent with the input's seq once the input is written, without waiting for the run. Answers NoSession when the session does not exist.",
      input: Schema.Struct({ session: SessionId, id: InputId, text: Schema.String }),
      output: Schema.Union([Sent, Duplicate, NoSession]),
    }),
    model: Action.query({
      description:
        "Answer the model a session's runs call: the model pico/loop/create stored for the session, as provider, model and an optional effort. Answers NoSession when pico/loop/create made no session with this id.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([SessionModel, NoSession]),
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
        "Stop the session's open run: end it as Interrupted and cancel its model request. Answers Interrupted with the seq of the run's end, or Idle and changes nothing when no run is open. An input sent during the stopped run starts no new run; the next send does.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Interrupted, Idle]),
    }),
    delete: Action.command({
      description:
        "Stop the session's run and delete the session with all its entries. Answers NotFound when no session has this id.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Deleted, NotFound]),
    }),
  },
  hooks: {
    request: Hook.define({
      description:
        "Runs before each model request of a run. The value is the session, the session's working directory as cwd, and the request: model, system parts, tools and entries. entries are every entry of the session in seq order, including entries of kinds other plugins wrote, which the loop turns into no message. The loop reads cwd from pico/transcript once when the run starts and passes that value to every hook of the run. The loop starts the request with the session's model, no system parts, no tools and the session's entries. Extend handlers append system parts, tools and entries. Filter handlers may drop tools, and drop or change entries. A filter handler that picks entries by kind keeps the entries of kinds it does not know, which a later handler may read. A system part is a text with a priority: after the last handler the loop sorts the parts by priority, lowest first and parts of equal priority in the order handlers appended them, and sends their texts with model, tools and the messages made from entries to pico/models/reply. The entries a handler returns change only the messages of this request: the loop never writes them, and it decides the run's next step from the transcript alone.",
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
  },
});
