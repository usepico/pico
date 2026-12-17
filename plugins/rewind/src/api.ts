import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Seq, SessionId } from "@usepico/transcript/api";

const Rewound = Schema.TaggedStruct("Rewound", { seq: Seq });
const Busy = Schema.TaggedStruct("Busy", {});
const NotAnInput = Schema.TaggedStruct("NotAnInput", {});
const Hidden = Schema.TaggedStruct("Hidden", {});
const NoSession = Schema.TaggedStruct("NoSession", {});

export const RewindApi = Plugin.api("pico/rewind", {
  actions: {
    to: Action.command({
      description:
        "Rewind a session to before one of its inputs: from then on the session's model requests leave out that input and every entry pico/loop wrote after it up to this call, as if they never happened, while pico/transcript keeps every entry. The next input continues the conversation from the entries before the rewound input. Writes one rewind entry to the session and answers Rewound with its seq. Answers Busy and writes nothing while the session has an open run; interrupt the run first. Answers NotAnInput when the session has no input at that seq, Hidden when an earlier rewind already left that input out, as a repeated call does, and NoSession when the session does not exist; none of them writes anything.",
      input: Schema.Struct({
        session: SessionId.annotate({ description: "The session's id" }),
        input: Seq.annotate({
          description: "The seq of the input entry to rewind to, as pico/loop send answered it",
        }),
      }),
      output: Schema.Union([Rewound, Busy, NotAnInput, Hidden, NoSession]),
    }),
  },
});
