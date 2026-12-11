import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/kernel-api";
import { Entry } from "./entry.ts";
import { InputId, Seq, SessionId } from "./ids.ts";
import { pageSize } from "./page-size.ts";

export { Entry, InputData } from "./entry.ts";
export { InputId, Seq, SessionId } from "./ids.ts";

const Created = Schema.TaggedStruct("Created", {});
const Exists = Schema.TaggedStruct("Exists", {});
const Deleted = Schema.TaggedStruct("Deleted", {});
const NotFound = Schema.TaggedStruct("NotFound", {});
const Sent = Schema.TaggedStruct("Sent", { seq: Seq });
const Duplicate = Schema.TaggedStruct("Duplicate", { seq: Seq });
const NoSession = Schema.TaggedStruct("NoSession", {});

export const TranscriptApi = Plugin.api("pico/transcript", {
  actions: {
    create: Action.command({
      description:
        "Create a session with an id you chose and its working directory. Answers Exists and changes nothing when a session with this id already exists.",
      input: Schema.Struct({ id: SessionId, cwd: Schema.String }),
      output: Schema.Union([Created, Exists]),
    }),
    session: Action.query({
      description:
        "Look up a session's id and working directory. Answers null when no session has this id.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.NullOr(Schema.Struct({ id: SessionId, cwd: Schema.String })),
    }),
    delete: Action.command({
      description:
        "Delete a session and all its entries. Answers NotFound when no session has this id.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Deleted, NotFound]),
    }),
    read: Action.query({
      description: `Read a session's entries in seq order. after and before are seqs and exclusive bounds. order asc starts at the oldest entry and desc at the newest, and limit counts from that end. Defaults: order asc, limit ${pageSize}.`,
      input: Schema.Struct({
        session: SessionId,
        after: Schema.optionalKey(Seq),
        before: Schema.optionalKey(Seq),
        order: Schema.optionalKey(Schema.Literals(["asc", "desc"])),
        limit: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
      }),
      output: Schema.Array(Entry),
    }),
    tail: Action.query({
      description:
        "Stream each entry of every session committed after the subscription starts, in seq order. When a session is deleted, its entries this stream has not read yet are skipped; entries it already read may still arrive. To miss nothing, subscribe first, then page each session with read: start after the last seq you hold, and read after the last seq of each page until a page holds fewer entries than the limit. read and this stream can return the same entry; keep one per seq.",
      stream: true,
      output: Entry,
    }),
    send: Action.command({
      description:
        "Append an input with your text to a session. The id makes a resend safe: when the session already has an input with this id, nothing is appended and the answer is Duplicate with that input's seq. Answers NoSession when the session does not exist.",
      input: Schema.Struct({ session: SessionId, id: InputId, text: Schema.String }),
      output: Schema.Union([Sent, Duplicate, NoSession]),
    }),
  },
});
