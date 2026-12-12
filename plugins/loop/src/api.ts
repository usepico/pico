import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/kernel-api";
import { CatalogModelRef } from "@pico/plugin-models-next/api";
import { Seq, SessionId } from "@pico/plugin-transcript/api";
import { InputId } from "./input-id.ts";

export { Input, ModelResult, Resume, RunEnd, RunStart, SessionModel } from "./entry.ts";
export { InputId } from "./input-id.ts";

const Created = Schema.TaggedStruct("Created", {});
const Exists = Schema.TaggedStruct("Exists", {});
const Sent = Schema.TaggedStruct("Sent", { seq: Seq });
const Duplicate = Schema.TaggedStruct("Duplicate", { seq: Seq });
const NoSession = Schema.TaggedStruct("NoSession", {});
const Interrupted = Schema.TaggedStruct("Interrupted", { seq: Seq });
const Idle = Schema.TaggedStruct("Idle", {});
const Deleted = Schema.TaggedStruct("Deleted", {});
const NotFound = Schema.TaggedStruct("NotFound", {});

export const LoopApi = Plugin.api("pico/loop", {
  actions: {
    create: Action.command({
      description:
        "Create a session with an id you chose, its working directory, and the model its runs call. model is a model of pi-catalog's catalog, as pico/models/reply takes it; a model the catalog lacks is invalid input. Answers Exists when a session with this id already exists; a session that has a model keeps it.",
      input: Schema.Struct({ id: SessionId, cwd: Schema.String, model: CatalogModelRef }),
      output: Schema.Union([Created, Exists]),
    }),
    send: Action.command({
      description:
        "Send a user message to a session. id is a ULID you choose for this input: sending the same id again writes nothing and answers Duplicate with the seq of the first input, so a resend is safe. When the session has no open run, the input starts one, which sends the session's messages to its model and writes the reply to the session's transcript; when a run is open, its next model request includes the input, or a new run starts for it when the run ends. Answers Sent with the input's seq once the input is written, without waiting for the run. Answers NoSession when the session does not exist.",
      input: Schema.Struct({ session: SessionId, id: InputId, text: Schema.String }),
      output: Schema.Union([Sent, Duplicate, NoSession]),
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
});
