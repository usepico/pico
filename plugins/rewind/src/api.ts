import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { InputId } from "@usepico/loop/api";
import { Seq, SessionId } from "@usepico/transcript/api";

export { hiddenFrom, markerKind, rangesOf, type Visibility, visibilityOf } from "./hidden.ts";
export { lineOf, type Place, type Tree, treeOf, type Version } from "./versions.ts";

const Rewound = Schema.TaggedStruct("Rewound", { seq: Seq });
const Duplicate = Schema.TaggedStruct("Duplicate", { seq: Seq });
const Busy = Schema.TaggedStruct("Busy", {});
const NotAPlace = Schema.TaggedStruct("NotAPlace", {});
const NoSession = Schema.TaggedStruct("NoSession", {});

export const RewindApi = Plugin.api("pico/rewind", {
  actions: {
    to: Action.define({
      description:
        "Make the conversation of a session go on after an entry of it. Later model requests hold the entries up to after and what the session writes from now on, and leave out every entry between after and this call, which the transcript keeps. Going back to an entry that an earlier call left out brings those entries back, and leaves out what came after them. A notice (pico/loop/notify) among the left-out entries stays when its start is on the conversation; the model then reads it once, where the notice sits in the log, and its run and reply are left out. A notice that stays with its start left out carries one added line in the request, and the stored entry does not. When the conversation goes back to an entry that an earlier call left out, the first input after it carries one more line saying that files may have changed in another version; the files themselves stay as they are. Writes one rewind entry and answers Rewound with its seq. id makes the call safe to repeat: when the session already has a rewind with this id, whatever its after, it answers Duplicate with that entry's seq, writes nothing and ends no run. The next pico/loop/send goes on from after. A place is an entry of this session that is directly followed by a message of the user or by a rewind, or the session's newest entry while no run is open; anything else, such as an entry in the middle of a reply, an entry of another session or one past the session's end, answers NotAPlace and writes nothing. Answers Busy when the place is right but the session has an open run, which pico/loop/interrupt ends; NoSession when the session does not exist.",
      input: Schema.Struct({
        session: SessionId,
        id: InputId.annotate({
          description:
            "Names this rewind. A caller that sends a message right after may pass the id of that message.",
        }),
        after: Seq.annotate({
          description:
            "The seq of the entry the conversation goes on after: the entry directly before a message to edit, or the last entry of a version to go back to",
        }),
      }),
      output: Schema.Union([Rewound, Duplicate, Busy, NotAPlace, NoSession]),
    }),
  },
});
