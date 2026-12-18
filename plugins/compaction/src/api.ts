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
    compact: Action.command({
      description:
        "Compact a session now: have the session's model summarize its conversation, so that the session's later model requests send the summary in place of the conversation it covers. The session's model gets the request the session would send now, as pico/loop/render answers it, with one user message appended that asks for the summary; model, system, tools and cacheKey stay as rendered, so a provider's prompt cache can reuse the session's prompt. No tool runs: when the reply calls tools, each call gets a failed result and the model is asked once more. Writes one compaction entry to the session with upTo, the seq render answered as through, the summary and the model's token usage, and answers Compacted with upTo. While pico/compaction is on, each later request of the session sends one user message holding the summary in place of every input, reply and tool result at or before upTo; pico/transcript keeps every entry, and pico/rewind/to an input at or before upTo brings them back. pico/compaction also compacts a session by itself, in the background, when a reply shows its request filled more than 75% of the model's context window. A compact works on an idle session and during a run, which goes on without waiting for it. Answers Busy while a compaction of the session runs or pico/compaction is deciding whether a reply calls for one, Empty when the session's newest summary already covers every reply from its model that the request the session would send now holds, and NoSession when the session does not exist; these call no model and write nothing. Answers Dropped with a reason and writes nothing when, after the compact started and before its summary was written, the session was rewound to an input at or before upTo (Rewound), another compaction of the session was written (Superseded), or the session was archived (Archived) or deleted (Deleted). Fails and writes nothing when the model call fails or its reply holds no text.",
      timeout: Duration.minutes(30),
      input: Schema.Struct({ session: SessionId.annotate({ description: "The session's id" }) }),
      output: Schema.Union([Compacted, Busy, Empty, NoSession, Dropped]),
    }),
  },
});
