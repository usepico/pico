import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Seq, SessionId } from "@usepico/transcript/api";

export { Compaction, compactionKind } from "./entry.ts";

const Compacted = Schema.TaggedStruct("Compacted", { upTo: Seq });
const Busy = Schema.TaggedStruct("Busy", {});
const Empty = Schema.TaggedStruct("Empty", {});
const NoSession = Schema.TaggedStruct("NoSession", {});
export const DropReason = Schema.Literals(["Rewound", "Superseded", "Archived", "Deleted"]);
export type DropReason = typeof DropReason.Type;
const Dropped = Schema.TaggedStruct("Dropped", { reason: DropReason });

export const ContextUsage = Schema.Struct({
  used: Schema.NullOr(Schema.Finite),
  contextWindow: Schema.NullOr(Schema.Finite),
  compactsAbove: Schema.NullOr(Schema.Finite),
});
export type ContextUsage = typeof ContextUsage.Type;

export const CompactionApi = Plugin.api("pico/compaction", {
  actions: {
    compact: Action.define({
      description:
        "Have the session's model summarize the session's conversation now, so its later model requests send the summary in place of every input, reply and tool result at or before upTo. pico/compaction also compacts a session on its own once a reply's request fills more than 75% of the model's context window. Works during a run, which does not wait for it; no tool runs. Writes a compaction entry and answers Compacted; each model request also writes a completion entry with purpose compaction. Answers Busy while another compaction of the session runs or is being decided, and Empty when the newest summary already covers every reply in the session's current request. Answers Dropped, writing no compaction entry, when the session was rewound to an input at or before upTo, compacted again, archived or deleted before the summary was written. Fails, writing no compaction entry, when the model call fails or its reply has no text.",
      timeout: Duration.minutes(30),
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Compacted, Busy, Empty, NoSession, Dropped]),
    }),
    context: Action.define({
      description:
        "Stream how full a session's context window is, in tokens, for a client that shows it: the current item first, then a new one when a reply, compaction, rewind or model change alters it, and none while nothing changed. A change to the session's profile or to what its provider lists shows with the next of those. Starts no compaction. A reader that falls behind gets the newest item, not each item in between. The item is null while the session's conversation has no reply: before its first, after a rewind took them all away, and while no session has this id (the stream then stays open and sends an item once it has a reply). used is what the request of the newest reply still in the conversation sent, input and cache reads and writes without the output, and is null after a compaction until a reply whose request came after it. contextWindow is what a request to the session's current model may hold, null when its provider lists none or pico/models/check fails. compactsAbove is the used above which pico/compaction compacts the session on its own, null when contextWindow is null or pico/compaction is off for the session. Ends without an error when the session is deleted. To show the share of the window, divide used by contextWindow and compare used with compactsAbove; do not work out the automatic limit yourself. A model result that failed is not a reply, so it changes nothing here.",
      stream: true,
      input: Schema.Struct({ session: SessionId }),
      output: Schema.NullOr(ContextUsage),
    }),
  },
});
