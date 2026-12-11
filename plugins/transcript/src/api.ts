import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/kernel-api";
import { Entry, Key, NewEntries } from "./entry.ts";
import { Seq, SessionId } from "./ids.ts";
import { pageSize } from "./page-size.ts";
import { Where } from "./where.ts";

export { Entry } from "./entry.ts";
export { Seq, SessionId } from "./ids.ts";

const Session = Schema.Struct({ id: SessionId, cwd: Schema.String });
const Created = Schema.TaggedStruct("Created", {});
const Exists = Schema.TaggedStruct("Exists", {});
const Deleted = Schema.TaggedStruct("Deleted", {});
const NotFound = Schema.TaggedStruct("NotFound", {});
const Written = Schema.TaggedStruct("Written", { seqs: Schema.Array(Seq) });
const Conflict = Schema.TaggedStruct("Conflict", { last: Schema.NullOr(Seq) });
const Duplicate = Schema.TaggedStruct("Duplicate", { key: Key, seq: Seq });
const NoSession = Schema.TaggedStruct("NoSession", {});

export const TranscriptApi = Plugin.api("pico/transcript", {
  actions: {
    create: Action.command({
      description:
        "Create a session with an id you chose and its working directory. Answers Exists and changes nothing when a session with this id already exists.",
      input: Session,
      output: Schema.Union([Created, Exists]),
    }),
    session: Action.query({
      description:
        "Look up a session's id and working directory. Answers null when no session has this id.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.NullOr(Session),
    }),
    list: Action.query({
      description:
        "List every session's id and working directory, in id order, which is the order they were created in.",
      output: Schema.Array(Session),
    }),
    delete: Action.command({
      description:
        "Delete a session and all its entries. Answers NotFound when no session has this id.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Deleted, NotFound]),
    }),
    read: Action.query({
      description: `Read a session's entries in seq order, and last, the seq of the session's newest entry of any kind, or null when it has none. after and before are seqs and exclusive bounds. where keeps the entries it matches: In keeps those whose kind is one of values. order asc starts at the oldest entry and desc at the newest, and limit counts from that end. None of these change last. Defaults: order asc, limit ${pageSize}. A session that does not exist reads as no entries and last null. To write only if nothing changed since this read, pass last to write as expect.last.`,
      input: Schema.Struct({
        session: SessionId,
        after: Schema.optionalKey(Seq),
        before: Schema.optionalKey(Seq),
        order: Schema.optionalKey(Schema.Literals(["asc", "desc"])),
        limit: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
        where: Schema.optionalKey(Where),
      }),
      output: Schema.Struct({ entries: Schema.Array(Entry), last: Schema.NullOr(Seq) }),
    }),
    tail: Action.query({
      description:
        "Stream each entry of every session committed after the subscription starts, in seq order. When a session is deleted, its entries this stream has not read yet are skipped; entries it already read may still arrive. To miss nothing, subscribe first, then page each session with read: start after the last seq you hold, and read after the last seq of each page until a page holds fewer entries than the limit. read and this stream can return the same entry; keep one per seq.",
      stream: true,
      output: Entry,
    }),
    write: Action.command({
      description:
        "Append entries to a session in the order given, all of them or none. kind names an entry for whoever reads it, data is any JSON value, and key, when given, is unique in the session. Answers Written with the new seqs in the order of entries. When the session already holds the key of an entry, nothing is written and the answer is Duplicate with the first such key and its entry's seq, so a resend is safe. Then expect: with it, the entries are written only while the seq of the session's newest entry of any kind equals expect.last, null meaning the session has no entries; otherwise nothing is written and the answer is Conflict with the current last, so read again, decide again and retry. Without expect the write does not depend on what the session holds. Answers NoSession when the session does not exist.",
      input: Schema.Struct({
        session: SessionId,
        entries: NewEntries,
        expect: Schema.optionalKey(Schema.Struct({ last: Schema.NullOr(Seq) })),
      }),
      output: Schema.Union([Written, Conflict, Duplicate, NoSession]),
    }),
  },
});
