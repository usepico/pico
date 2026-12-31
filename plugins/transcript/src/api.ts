import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Entry, Key, Kind, NewEntries } from "./entry.ts";
import { Seq, SessionId } from "./ids.ts";
import { pageSize } from "./page-size.ts";
import { Where } from "./where.ts";

export { Entry } from "./entry.ts";
export { Seq, SessionId } from "./ids.ts";

export const sessionMention = "pico/transcript/session";

const Limit = Schema.Int.check(Schema.isGreaterThan(0));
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
    create: Action.define({
      description:
        "Create a session with an id you choose and its working directory. Answers Exists, changing nothing, when a session has this id already. Answers Deleted, changing nothing, when a session with this id was deleted: a deleted session's id is never a session again, so choose a new id.",
      input: Session,
      output: Schema.Union([Created, Exists, Deleted]),
    }),
    "was-deleted": Action.define({
      description:
        "Whether a session with this id existed and was deleted. false for an id that never had a session. Once true, always true.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Boolean,
    }),
    "deleted-sessions": Action.define({
      description:
        "List the id and deletion time, in ms since the epoch, of every session that was deleted, ordered by id. A session is listed from the moment its delete commits, for ever. The ids are the ones was-deleted answers true for.",
      output: Schema.Array(Schema.Struct({ id: SessionId, deletedAt: Schema.Int })),
    }),
    session: Action.define({
      description:
        "Look up a session's id and working directory; null when no session has this id.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.NullOr(Session),
    }),
    list: Action.define({
      description: "List every session's id and working directory, ordered by id.",
      output: Schema.Array(Session),
    }),
    sessions: Action.define({
      description:
        "Stream the list that list answers: every session's id and working directory, ordered by id. The first item is the current list; after each create or delete commits, the next item is the whole new list. A reader that falls behind gets the newest list, not each list in between.",
      stream: true,
      output: Schema.Array(Session),
    }),
    delete: Action.define({
      description: "Delete a session and all its entries.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Deleted, NotFound]),
    }),
    read: Action.define({
      description: `Read a session's entries in seq order, with last, the seq of the session's newest entry of any kind. after and before are exclusive bounds; where In keeps the entries whose kind is one of values; order asc starts at the oldest entry and desc at the newest, and limit counts from that end. None of these change last. Defaults: order asc, limit ${pageSize}. A session that does not exist reads as no entries. To write only if nothing changed since this read, pass last to write as expect.last.`,
      input: Schema.Struct({
        session: SessionId,
        after: Schema.optionalKey(Seq),
        before: Schema.optionalKey(Seq),
        order: Schema.optionalKey(Schema.Literals(["asc", "desc"])),
        limit: Schema.optionalKey(Limit),
        where: Schema.optionalKey(Where),
      }),
      output: Schema.Struct({ entries: Schema.Array(Entry), last: Schema.NullOr(Seq) }),
    }),
    first: Action.define({
      description:
        "Read the oldest entry of a kind of many sessions at once, such as each session's first input. Answers them in the order of sessions and leaves out a session without such an entry or that does not exist. For one session, use read with where, order asc and limit 1.",
      input: Schema.Struct({ sessions: Schema.Array(SessionId), kind: Kind }),
      output: Schema.Array(Entry),
    }),
    newest: Action.define({
      description:
        "Read the newest entry of each of several kinds for many sessions at once, such as each session's newest run-end. entries holds, for each session in the order of sessions, the newest entry of each kind in the order of kinds, leaving out a kind a session has no entry of and a session that does not exist; head is the seq of the newest entry of any session, taken at the same moment as entries, so an entry that the tail brings with a higher seq is newer than this answer, and an entry at or below it is no newer than the one in entries of its kind. For one session's entries in order, use read.",
      input: Schema.Struct({
        sessions: Schema.Array(SessionId),
        kinds: Schema.NonEmptyArray(Kind),
      }),
      output: Schema.Struct({ entries: Schema.Array(Entry), head: Seq }),
    }),
    across: Action.define({
      description:
        "Read the entries of one kind from every session, in seq order, each with its session's cwd. after is an exclusive seq bound; limit counts from the oldest entry after it. Answers [] when no entry of the kind follows after. A deleted session's entries are gone, so a reader that must keep what they say reads them before the delete. For one session, use read with where.",
      input: Schema.Struct({
        kind: Kind,
        after: Seq,
        limit: Limit,
      }),
      output: Schema.Array(Schema.Struct({ ...Entry.fields, cwd: Schema.String })),
    }),
    head: Action.define({
      description:
        "Answer the seq of the newest entry of any session now, 0 when there is none. Every entry written later has a higher seq, also when the newest entry's session is deleted before that.",
      output: Seq,
    }),
    tail: Action.define({
      description:
        "Stream each entry of every session committed after the subscription starts, in seq order; entries of a deleted session that the stream has not read yet are skipped. To miss nothing, subscribe first, then page each session with read, after the last seq you hold, until a page holds fewer entries than the limit. read and this stream can return the same entry; keep one per seq. To stream a single session, use follow, which does this paging for you.",
      stream: true,
      output: Entry,
    }),
    follow: Action.define({
      description:
        "Stream one session's entries in seq order, each seq once: first every entry with a seq above after, or all of them without after, then each entry as it is committed. Fails when no session has this id. Ends when the session is deleted; entries the stream has not read by then are skipped.",
      stream: true,
      input: Schema.Struct({ session: SessionId, after: Schema.optionalKey(Seq) }),
      output: Entry,
    }),
    write: Action.define({
      description:
        "Append entries to a session in the order given, all of them or none. kind names an entry for whoever reads it, and key, when given, is unique in the session. Answers Written with the new seqs in the order of entries. Answers Duplicate, writing nothing, with the first key the session already holds and its entry's seq, so a resend is safe. With expect, writes only while the seq of the session's newest entry equals expect.last, null meaning it has none; otherwise answers Conflict with the current last and writes nothing, so read again, decide again and retry.",
      input: Schema.Struct({
        session: SessionId,
        entries: NewEntries,
        expect: Schema.optionalKey(Schema.Struct({ last: Schema.NullOr(Seq) })),
      }),
      output: Schema.Union([Written, Conflict, Duplicate, NoSession]),
    }),
  },
});
