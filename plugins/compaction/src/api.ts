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

export const CompactionApi = Plugin.api("pico/compaction", {
  actions: {
    compact: Action.define({
      description:
        "Have the session's model summarize the session's conversation now, so its later model requests send the summary in place of every input, reply and tool result at or before upTo. pico/compaction also compacts a session on its own once a reply's request fills more than 75% of the model's context window. Works during a run, which does not wait for it; no tool runs. Writes a compaction entry and answers Compacted; each model request also writes a completion entry with purpose compaction. Answers Busy while another compaction of the session runs or is being decided, and Empty when the newest summary already covers every reply in the session's current request. Answers Dropped, writing no compaction entry, when the session was rewound to an input at or before upTo, compacted again, archived or deleted before the summary was written. Fails, writing no compaction entry, when the model call fails or its reply has no text.",
      timeout: Duration.minutes(30),
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Union([Compacted, Busy, Empty, NoSession, Dropped]),
    }),
  },
});
